"use strict";
/*
 * GIF export: the encoder, the animation timeline and the download.
 * Needs army.js and battlefield.js to be loaded first. Uses the page state from ui.js.
 */

const GIF_SLIDE_STEP_MS = 100;    // 10 pictures a second while boxes slide
const GIF_DRAIN_STEP_MS = 200;    // 5 pictures a second while morale borders shrink
const GIF_END_HOLD_MS = 6000;     // pause on the result before the GIF loops
const GIF_MIN_WIDTH = 720;       // wide enough for the withdrawal label beside the summary

/**
 * Minimal GIF89a encoder: one shared 256-colour palette, endless looping, LZW compression.
 * Every frame after the first stores only the rectangle that changed.
 * First call count() with each frame, then add() with each frame, then finish().
 */
class GifEncoder {
  constructor(width, height, requiredColors) {
    this.width = width;
    this.height = height;
    this.required = requiredColors.map((hex) => {
      const n = parseInt(hex.slice(1), 16);
      return (n >> 16) | (n & 0xff00) | ((n & 0xff) << 16); // same byte order as canvas pixels
    });
    this.histogram = new Map();
    this.cache = new Map();
    this.palette = null;
    this.last = null;
    this.bytes = [];
  }

  count(rgba) {
    const pixels = new Uint32Array(rgba.buffer);
    for (let i = 0; i < pixels.length; i++) {
      const color = pixels[i] & 0xffffff;
      this.histogram.set(color, (this.histogram.get(color) ?? 0) + 1);
    }
  }

  word(value) {
    this.bytes.push(value & 255, value >> 8);
  }

  string(value) {
    for (const character of value) this.bytes.push(character.charCodeAt(0));
  }

  /** The key colours, plus the most common others */
  writeHeader() {
    const common = [...this.histogram].sort((a, b) => b[1] - a[1]).map((entry) => entry[0]);
    this.palette = [...new Set([...this.required, ...common])].slice(0, 256);
    this.string("GIF89a");
    this.word(this.width);
    this.word(this.height);
    this.bytes.push(0xf7, 0, 0);
    for (let i = 0; i < 256; i++) {
      const color = this.palette[i] ?? 0;
      this.bytes.push(color & 255, (color >> 8) & 255, (color >> 16) & 255);
    }
    this.bytes.push(0x21, 0xff, 11);
    this.string("NETSCAPE2.0");
    this.bytes.push(3, 1, 0, 0, 0); // loop forever
  }

  nearest(color) {
    let index = this.cache.get(color);
    if (index !== undefined) return index;
    let best = Infinity;
    this.palette.forEach((other, i) => {
      const distance = ((color & 255) - (other & 255)) ** 2 +
        (((color >> 8) & 255) - ((other >> 8) & 255)) ** 2 +
        ((color >> 16) - (other >> 16)) ** 2;
      if (distance < best) { best = distance; index = i; }
    });
    this.cache.set(color, index);
    return index;
  }

  add(rgba, delayMs) {
    if (!this.palette) this.writeHeader();
    const { width, height } = this;
    const pixels = new Uint32Array(rgba.buffer);
    const indexed = new Uint8Array(pixels.length);
    for (let i = 0; i < pixels.length; i++) indexed[i] = this.nearest(pixels[i] & 0xffffff);

    let left = 0, top = 0, right = width - 1, bottom = height - 1;
    if (this.last) {
      left = width; top = height; right = -1; bottom = -1;
      for (let i = 0; i < indexed.length; i++) {
        if (indexed[i] === this.last[i]) continue;
        const x = i % width;
        const y = (i - x) / width;
        left = Math.min(left, x); right = Math.max(right, x);
        top = Math.min(top, y); bottom = Math.max(bottom, y);
      }
      if (right < 0) left = top = right = bottom = 0; // nothing changed
    }
    this.last = indexed;

    this.bytes.push(0x21, 0xf9, 4, 0x04);
    this.word(Math.round(delayMs / 10)); // GIF delays are in hundredths of a second
    this.bytes.push(0, 0, 0x2c);
    this.word(left);
    this.word(top);
    this.word(right - left + 1);
    this.word(bottom - top + 1);
    this.bytes.push(0);
    this.compress(indexed, left, top, right, bottom);
  }

  compress(indexed, left, top, right, bottom) {
    const CLEAR = 256;
    const END = 257;
    const data = [];
    let codeSize = 9, nextCode = 258, dictionary = new Map(), buffer = 0, bitCount = 0;
    const emit = (code) => {
      buffer |= code << bitCount;
      bitCount += codeSize;
      while (bitCount >= 8) {
        data.push(buffer & 255);
        buffer >>>= 8;
        bitCount -= 8;
      }
    };

    emit(CLEAR);
    let current = -1;
    for (let y = top; y <= bottom; y++) {
      for (let x = left; x <= right; x++) {
        const pixel = indexed[y * this.width + x];
        if (current < 0) { current = pixel; continue; }
        const key = (current << 8) | pixel;
        const found = dictionary.get(key);
        if (found !== undefined) { current = found; continue; }
        emit(current);
        if (nextCode === 4096) {
          emit(CLEAR);
          codeSize = 9;
          nextCode = 258;
          dictionary = new Map();
        } else {
          if (nextCode === 1 << codeSize) codeSize++;
          dictionary.set(key, nextCode++);
        }
        current = pixel;
      }
    }
    emit(current);
    emit(END);
    if (bitCount > 0) data.push(buffer & 255);

    this.bytes.push(8); // minimum code size
    for (let i = 0; i < data.length; i += 255) {
      const length = Math.min(255, data.length - i);
      this.bytes.push(length);
      for (let j = 0; j < length; j++) this.bytes.push(data[i + j]);
    }
    this.bytes.push(0);
  }

  finish() {
    this.bytes.push(0x3b);
    return new Blob([new Uint8Array(this.bytes)], { type: "image/gif" });
  }
}

/** The list of pictures in the animation, with how long each one stays up */
function gifTimeline(battle) {
  const frames = battle.frames;
  const timeline = [{ frame: frames[0], previous: null, elapsed: ROUND_MS, finalText: "", delay: DEPLOYMENT_MS }];
  for (let k = 1; k < frames.length; k++) {
    let time = 0;
    while (time < ROUND_MS) {
      const step = time < SLIDE_MS ? GIF_SLIDE_STEP_MS : GIF_DRAIN_STEP_MS;
      time += step;
      timeline.push({
        frame: frames[k],
        previous: frames[k - 1],
        elapsed: time,
        // As on the canvas, the result is on every picture of the last round, from the moment it starts
        finalText: k === frames.length - 1 ? battle.winner() : "",
        delay: step,
      });
    }
  }
  timeline[timeline.length - 1].delay = GIF_END_HOLD_MS;
  return timeline;
}

async function exportGif() {
  const battle = currentBattle;
  if (!battle) return;
  exportButton.disabled = true;
  exportStatus.textContent = "";

  try {
    // A separate canvas at a fixed scale: same GIF on every screen, and playback is not disturbed
    const largest = Math.max(...battle.frames[0].armies.map((units) => units.length));
    const gifWidth = Math.max(GIF_MIN_WIDTH, largest * SLOT_MIN + 16);
    const offscreen = document.createElement("canvas");
    offscreen.width = gifWidth;
    offscreen.height = HEIGHT;
    const gifContext = offscreen.getContext("2d", { willReadFrequently: true });
    const encoder = new GifEncoder(gifWidth, HEIGHT,
      [backgroundFor(battle.frames[0].terrain), "#000000", "#1f2d1f", ...ARMY_COLORS, ...BOX_COLORS]);
    const timeline = gifTimeline(battle);
    let done = 0;

    // Pass 1 picks the colours, pass 2 encodes. Only one picture is held at a time.
    for (const pass of ["count", "add"]) {
      for (const moment of timeline) {
        renderScene({ ...moment, ctx: gifContext, width: gifWidth, visibleWidth: gifWidth,
                      centre: gifWidth / 2, boxes: [] });
        encoder[pass](gifContext.getImageData(0, 0, gifWidth, HEIGHT).data, moment.delay);
        done++;
        exportButton.textContent = `Creating GIF… ${Math.floor((done * 100) / (timeline.length * 2))}%`;
        await new Promise((resolve) => setTimeout(resolve)); // let the page respond
        if (currentBattle !== battle) return; // Reset was pressed
      }
    }

    const url = URL.createObjectURL(encoder.finish());
    const link = document.createElement("a");
    link.href = url;
    link.download = "battle.gif";
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    exportStatus.textContent = "GIF created. Check your downloads.";
  } catch (error) {
    console.error(error);
    if (currentBattle === battle) exportStatus.textContent = "The GIF could not be created.";
  }
  if (currentBattle === battle) {
    exportButton.disabled = false;
    exportButton.textContent = "Export GIF";
  }
}
