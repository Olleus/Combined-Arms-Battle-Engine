"use strict";
/*
 * Page behaviour: battle recording, playback, controls and hints.
 * Needs battle.js, army.js, battlefield.js and gif.js, and HINTS as defined in index.html,
 * to be loaded first.
 */


/* ---------- Settings ---------- */

const HINT_MS = 15000;

/* ---------- Battle recording ---------- */

/** Copy of everything needed to draw one moment of the battle */
function snapshot(battle, title, { phase = null, inactiveAtStart = new Set() } = {}) {
  const armies = [battle.armyA, battle.armyB];
  return {
    title,
    terrain: battle.terrain.name,
    phase, // null for deployment
    momentum: battle.momentum,
    summaries: armies.map((army) => ({ morale: army.morale, hp: army.hp, canRetreat: battle.canRetreat(army) })),
    armies: armies.map((army) => army.allUnits.map((unit) => ({
      name: unit.name,
      morale: unit.morale,
      hp: unit.hp,
      defense: unit.defense, // like engagement, these never change during a battle
      offense: unit.offense,
      engagement: unit.engagement, // never changes during a battle, so it needs no copy
      inactiveAtStart: inactiveAtStart.has(unit),
    }))),
  };
}

/** The same battle rules, with a snapshot saved after every round */
class RecordedBattle extends Battle {
  constructor(terrain, armyA, armyB, randomScale = 0) {
    super(terrain, armyA, armyB, randomScale);
    // Nothing has happened yet
    this.frames = [snapshot(this, "Deployment")];
  }

  fightRound(phase, roundNum) {
    // Noted before any damage: these units take no part in the round
    const units = [...this.armyA.allUnits, ...this.armyB.allUnits];
    const inactiveAtStart = new Set(units.filter((unit) => !unit.active));
    super.fightRound(phase, roundNum);
    // Positions reflect the start of this round; momentum, morale and HP are its results
    this.frames.push(snapshot(this, `${phaseTitle(phase)}: Round ${roundNum + 1}`, { phase, inactiveAtStart }));
  }
}


/* ---------- Page elements ---------- */

const startButton = byId("start");
const pauseButton = byId("pause");
const exportButton = byId("export");
const exportStatus = byId("exportStatus");


/* ---------- Playback state ---------- */

let frame = null;       // snapshot being shown (null = empty field)
let previous = null;    // snapshot being slid away from
let roundStart = 0;     // when the round being shown began
let animationId = 0;
let timerId = 0;
let paused = false;
let pausedAt = 0;
let nextRoundAt = 0;        // when the next round is due
let advanceRound = null;    // shows the next round; null when none is left
let roundFinished = null;   // runs when the current round's animation finishes
let currentBattle = null;
let finalText = "";
let elapsed = ROUND_MS; // time into the current round's animation, in ms

/** Each round: boxes slide first, then morale borders shrink until the round ends */
function animate(now) {
  // Deployment has nothing to animate from, so it is shown finished
  elapsed = previous ? Math.min(ROUND_MS, Math.max(0, now - roundStart)) : ROUND_MS;
  if (elapsed < ROUND_MS) {
    draw();
    animationId = requestAnimationFrame(animate);
  } else {
    const onFinished = roundFinished;
    roundFinished = null;
    if (onFinished) onFinished();
    draw();
  }
}

function showFrame(next, onFinished) {
  previous = frame;
  frame = next;
  roundStart = performance.now();
  roundFinished = onFinished;
  cancelAnimationFrame(animationId);
  animate(roundStart);
}

function scheduleNextRound(delay) {
  nextRoundAt = performance.now() + delay;
  timerId = setTimeout(advanceRound, delay);
}

function play(battle) {
  const frames = battle.frames;
  let index = 0;
  advanceRound = () => {
    const isLast = index === frames.length - 1;
    const duration = index === 0 ? DEPLOYMENT_MS : ROUND_MS;
    if (isLast) showResult(battle); // the result is shown for the whole of the last round
    showFrame(frames[index], isLast ? () => { pauseButton.disabled = true; } : null);
    index++;
    if (isLast) advanceRound = null;
    else scheduleNextRound(duration);
  };
  pauseButton.disabled = false;
  advanceRound();
}

/** Freezes both the round timer and any animation in progress; resuming continues where they stopped */
function togglePause() {
  paused = !paused;
  pauseButton.textContent = paused ? "Play" : "Pause";
  if (paused) {
    pausedAt = performance.now();
    clearTimeout(timerId);
    cancelAnimationFrame(animationId);
  } else {
    const now = performance.now();
    roundStart += now - pausedAt;
    if (advanceRound) scheduleNextRound(Math.max(0, nextRoundAt - pausedAt));
    if (elapsed < ROUND_MS) animate(now);
  }
}

function showResult(battle) {
  finalText = battle.winner();
  canvas.setAttribute("aria-label", `Battlefield. ${finalText}`);
}

function setLocked(locked) {
  startButton.disabled = locked;
  form.querySelectorAll("input, select").forEach((control) => { control.disabled = locked; });
}

function reset() {
  currentBattle = null;   // also cancels an export in progress
  exportButton.disabled = true;
  exportButton.textContent = "Export GIF";
  exportStatus.textContent = "";
  clearTimeout(timerId);
  cancelAnimationFrame(animationId);
  frame = previous = pointer = null;
  advanceRound = roundFinished = null;
  elapsed = ROUND_MS;
  finalText = "";
  canvas.setAttribute("aria-label", "Battlefield");
  paused = false;
  pauseButton.textContent = "Pause";
  pauseButton.disabled = true;
  warning.hidden = true;
  setLocked(false);
  updateSummary();   // the tab may have changed during the battle
  draw();
}

form.addEventListener("submit", (event) => {
  event.preventDefault();
  if (startButton.disabled) return;

  const armies = createArmies();
  if (!armies) return;
  const battle = new RecordedBattle(selectedTerrain(), armies[0], armies[1], selectedRandomness()).fight();

  setLocked(true);
  frame = previous = null;
  currentBattle = battle;
  exportButton.disabled = false;
  play(battle);
  byId("playbackControls").scrollIntoView({ block: "nearest", behavior: "smooth" });
});

byId("reset").addEventListener("click", reset);
pauseButton.addEventListener("click", togglePause);
exportButton.addEventListener("click", exportGif);

/* ---------- Hints ---------- */

let hintIndex = Math.floor(Math.random() * HINTS.length);
let hintTimer = 0;

/** Shows a hint (wrapping round at either end) and restarts the countdown to the next one */
function showHint(index) {
  hintIndex = (index + HINTS.length) % HINTS.length;
  byId("hintText").textContent = "Tip " + String(hintIndex+1) + ": " + HINTS[hintIndex];
  clearTimeout(hintTimer);
  hintTimer = setTimeout(() => showHint(hintIndex + 1), HINT_MS);
}

byId("hintPrevious").addEventListener("click", () => showHint(hintIndex - 1));
byId("hintNext").addEventListener("click", () => showHint(hintIndex + 1));
showHint(hintIndex);

draw();
