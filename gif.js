"use strict";
/*
 * Video export (this file keeps its old name gif.js so index.html needs no change).
 * Records the battle by playing it again on an off-screen canvas at the normal speed and capturing that
 * canvas with MediaRecorder. The result is a .mp4 or .webm file, whichever the browser can make.
 * Needs army.js and battlefield.js to be loaded first. Uses the page state from ui.js.
 * The page should be served over http(s): the browser refuses to capture a canvas once pictures from
 * local files have been drawn on it. Keep the tab visible while recording, or the browser slows it down.
 */

const EXPORT_LABEL = "Export Video";
byId("export").textContent = EXPORT_LABEL;   // the button in index.html still says GIF

const VIDEO_MIN_WIDTH = 720;     // wide enough for the withdrawal label beside the summary
const VIDEO_FPS = 30;
const VIDEO_END_HOLD_MS = 4000;  // pause on the result before the video ends
const VIDEO_TYPES = ["video/mp4;codecs=avc1", "video/mp4", "video/webm;codecs=vp9", "video/webm"];

/** What to draw t ms after the start: deployment, then each round in turn, then the result held */
function videoMoment(battle, t) {
  const frames = battle.frames;
  const last = frames.length - 1;
  if (t < DEPLOYMENT_MS) return { frame: frames[0], previous: null, elapsed: ROUND_MS, finalText: "" };
  const round = Math.min(last, 1 + Math.floor((t - DEPLOYMENT_MS) / ROUND_MS));
  const elapsed = Math.min(ROUND_MS, t - DEPLOYMENT_MS - (round - 1) * ROUND_MS);
  // As on screen, the result is shown for the whole of the last round
  return { frame: frames[round], previous: frames[round - 1], elapsed, finalText: round === last ? battle.winner() : "" };
}

async function exportVideo() {
  const battle = currentBattle;
  if (!battle) return;
  exportButton.disabled = true;
  exportStatus.textContent = "";

  try {
    const type = window.MediaRecorder && VIDEO_TYPES.find((t) => MediaRecorder.isTypeSupported(t));
    if (!type) throw new Error("This browser cannot record video");

    // A separate canvas at a fixed scale: same video on every screen, and playback is not disturbed
    const largest = Math.max(...battle.frames[0].armies.map((units) => units.length));
    const videoWidth = Math.max(VIDEO_MIN_WIDTH, largest * SLOT_MIN + 16);
    const offscreen = document.createElement("canvas");
    offscreen.width = videoWidth;
    offscreen.height = HEIGHT;
    const videoContext = offscreen.getContext("2d");
    const total = DEPLOYMENT_MS + (battle.frames.length - 1) * ROUND_MS + VIDEO_END_HOLD_MS;
    const drawAt = (t) => renderScene({ ...videoMoment(battle, t), ctx: videoContext, width: videoWidth,
                                        visibleWidth: videoWidth, centre: videoWidth / 2, boxes: [] });

    drawAt(0);
    const stream = offscreen.captureStream(VIDEO_FPS);
    const recorder = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 1000000 });
    const chunks = [];
    recorder.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
    const stopped = new Promise((resolve) => { recorder.onstop = resolve; });
    recorder.start();

    const startedAt = performance.now();
    let t = 0;
    while (t < total) {
      t = Math.min(total, performance.now() - startedAt);
      drawAt(t);   // drawing every tick makes the browser capture a frame, even while the picture is still
      exportButton.textContent = `Recording… ${Math.floor((t * 100) / total)}%`;
      await new Promise((resolve) => setTimeout(resolve, 1000 / VIDEO_FPS));
      if (currentBattle !== battle) {   // Reset was pressed
        recorder.stop();
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
    }
    recorder.stop();
    stream.getTracks().forEach((track) => track.stop());
    await stopped;

    const url = URL.createObjectURL(new Blob(chunks, { type: type.split(";")[0] }));
    const link = document.createElement("a");
    link.href = url;
    link.download = type.startsWith("video/mp4") ? "battle.mp4" : "battle.webm";
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    exportStatus.textContent = "Video created. Check your downloads.";
  } catch (error) {
    console.error(error);
    if (currentBattle === battle) exportStatus.textContent = "The video could not be created.";
  }
  if (currentBattle === battle) {
    exportButton.disabled = false;
    exportButton.textContent = EXPORT_LABEL;
  }
}
