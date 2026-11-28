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
function snapshot(armies, title, { deployment = false, inactiveAtStart = new Set() } = {}) {
  return {
    title,
    momentum: armies.map((army) => army.momentum),
    summaries: armies.map((army) => ({ morale: army.morale, hp: army.hp, canRetreat: army.canRetreat })),
    armies: armies.map((army) => army.allUnits.map((unit) => ({
      name: unit.name,
      morale: unit.morale,
      hp: unit.hp,
      // 0 is fully back, 1 fully forward. Units that began the round inactive are fully back.
      // Otherwise proportional to the engagement value, whose maximum is 1 + MIN_ENGAGEMENT.
      position: deployment || inactiveAtStart.has(unit) ? 0 : army.unitEngagedValue(unit) / (1 + MIN_ENGAGEMENT),
    }))),
  };
}

/** The same battle rules, with a snapshot saved after every round */
class RecordedBattle extends Battle {
  constructor(armyA, armyB) {
    super(armyA, armyB);
    // Nothing has happened yet, so every unit starts at the back
    this.frames = [snapshot([armyA, armyB], "Deployment", { deployment: true })];
  }

  fightRound(phase, roundNum) {
    const armies = [this.armyA, this.armyB];
    // Noted before any damage, matching the moment engagement is calculated
    const inactiveAtStart = new Set(armies.flatMap((army) => army.allUnits.filter((unit) => !unit.active)));
    super.fightRound(phase, roundNum);
    // Positions reflect the start of this round; momentum, morale and HP are its results
    this.frames.push(snapshot(armies, `${phaseTitle(phase)}: Round ${roundNum + 1}`, { inactiveAtStart }));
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
    showFrame(frames[index], isLast ? () => showResult(battle) : null);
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

function resultText(battle) {
  const [a, b] = [battle.armyA.active, battle.armyB.active];
  // An army wins if it still has an active unit and the other has none
  if (a && !b) return `${ARMY_NAMES[0]} Wins`;
  if (b && !a) return `${ARMY_NAMES[1]} Wins`;
  return "Draw";
}

function showResult(battle) {
  finalText = resultText(battle);

  canvas.setAttribute("aria-label", `Battlefield. ${finalText}`);
  pauseButton.disabled = true;
}

function setLocked(locked) {
  startButton.disabled = locked;
  form.querySelectorAll("input").forEach((input) => { input.disabled = locked; });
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
  draw();
}

form.addEventListener("submit", (event) => {
  event.preventDefault();
  if (startButton.disabled) return;

  const armies = createArmies();
  if (!armies) return;
  const battle = new RecordedBattle(armies[0], armies[1]).fight();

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
  byId("hintText").textContent = "Tip: " + HINTS[hintIndex];
  clearTimeout(hintTimer);
  hintTimer = setTimeout(() => showHint(hintIndex + 1), HINT_MS);
}

byId("hintPrevious").addEventListener("click", () => showHint(hintIndex - 1));
byId("hintNext").addEventListener("click", () => showHint(hintIndex + 1));
showHint(hintIndex);

draw();
