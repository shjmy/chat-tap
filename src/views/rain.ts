// "Chat rain" for the idle front: every chat message drops a grain in the chatter's colour; grains
// fall, pile up like sand at the bottom, dim with age and slowly sink away through the floor (oldest
// first). The whole 72x16 field is drawn as one xpmbitmap. Pure and bounded: fixed arrays, a seeded
// random generator, no timers.
//
// Built for a slow runtime (JerryScript on the bar): settled grains live in per-column stacks, only a
// few grains are ever "falling", and the settled part of each XPM row is cached until it changes.

import { parseHex, scale, toHex } from "./icons.ts";

export const RAIN_W = 72;
export const RAIN_H = 16;

/** One fall step every TICK_MS: about 2 s from the top to the bottom. Calm on camera. */
const TICK_MS = 125;
/** Grains dim after this long. */
const DIM_AFTER_MS = 20000;
/** A column's bottom grain sinks away once it is this old (shorter when the field is full). */
const SINK_AFTER_MS = 40000;
/** Chance per tick that a column whose bottom grain is old enough sinks by one. */
const SINK_CHANCE = 0.04;
/** Ticks run per step() at most, so a long pause does not stall a frame. */
const MAX_TICKS_PER_STEP = 16;
/** Grains in the air at once; drops beyond this are skipped (a burst still looks like a burst). */
export const MAX_FALLING = 40;
/** Refresh the cached rows this often so grains dim on time. */
const DIM_REFRESH_TICKS = 8;

// Palette: index 0 is empty. Then 12 hues, grey and white, each in a fresh and a dim level.
const HUES = 12;
const GREY = HUES; // colour slot 12
const WHITE = HUES + 1; // colour slot 13 (mentions, first-timers)
const SLOTS = HUES + 2;
/** How bright grains are: chatter colours dimmed to stay calm on the LEDs. */
const FRESH = 0.55;
const DIM = 0.32;

/** XPM letters for palette indices (index 0 = "."). */
const LETTERS = ".abcdefghijklmnopqrstuvwxyzABCDEFG";

interface Grain {
  x: number;
  y: number;
  slot: number;
  born: number;
}

export interface Rain {
  /** Settled grains per column, bottom first: height, colour slot and birth tick. */
  readonly height: Uint8Array;
  readonly slot: Uint8Array;
  readonly born: Uint32Array;
  /** Grains in the air (at most MAX_FALLING). */
  readonly falling: Grain[];
  /** Grains on the field, settled and falling. */
  count: number;
  /** Leftover ms not yet turned into ticks. */
  carryMs: number;
  ticks: number;
  /** Random generator state. */
  seed: number;
  /** Drops asked for since creation (lifetime counter). */
  dropped: number;
  /** Cached settled part of each XPM row, and whether it must be rebuilt. */
  readonly rows: string[];
  readonly dirty: Uint8Array;
}

const EMPTY_ROW = new Array(RAIN_W + 1).join(".");

export function createRain(seed = 1): Rain {
  const rows: string[] = [];
  for (let y = 0; y < RAIN_H; y++) rows.push(EMPTY_ROW);
  return {
    height: new Uint8Array(RAIN_W),
    slot: new Uint8Array(RAIN_W * RAIN_H),
    born: new Uint32Array(RAIN_W * RAIN_H),
    falling: [],
    count: 0,
    carryMs: 0,
    ticks: 0,
    seed: seed >>> 0 || 1,
    dropped: 0,
    rows,
    dirty: new Uint8Array(RAIN_H),
  };
}

/** mulberry32: small, fast, deterministic. Returns 0..1. */
function random(r: Rain): number {
  r.seed = (r.seed + 0x6d2b79f5) >>> 0;
  let t = r.seed;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

/** Quantise a chatter colour to a colour slot: one of 12 hues, or grey for none / washed-out colours. */
export function colorSlot(color: string | null): number {
  if (color === null || color === "") return GREY;
  const [r, g, b] = parseHex(color);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  if (max < 40 || max - min < 40) return GREY;
  let h: number;
  const d = max - min;
  if (max === r) h = ((g - b) / d + 6) % 6;
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return Math.round(h * 2) % HUES; // 6 sectors x 2 = 12 hues
}

/** The full-brightness colour of a slot. Hues avoid pure red and pure blue. */
function slotColor(slot: number): string {
  if (slot === GREY) return "#C8C8C8";
  if (slot === WHITE) return "#FFF4E0";
  // Hue wheel at fixed saturation; nudge 0 (red) to coral and 8 (blue) to sky.
  const hue = slot === 0 ? 0.3 : slot === 8 ? 7.6 : slot;
  const sector = (hue / 2) % 6;
  const f = sector - Math.floor(sector);
  const hi = 255;
  const lo = 70;
  const up = Math.round(lo + (hi - lo) * f);
  const down = Math.round(hi - (hi - lo) * f);
  switch (Math.floor(sector)) {
    case 0:
      return toHex(hi, up, lo);
    case 1:
      return toHex(down, hi, lo);
    case 2:
      return toHex(lo, hi, up);
    case 3:
      return toHex(lo, down, hi);
    case 4:
      return toHex(up, lo, hi);
    default:
      return toHex(hi, lo, down);
  }
}

/** Palette index for a slot at a brightness level (0 fresh, 1 dim). */
function paletteIndex(slot: number, dim: boolean): number {
  return 1 + slot * 2 + (dim ? 1 : 0);
}

/** Number of palette entries the field uses (empty + 2 per slot), plus extras. */
export const RAIN_COLORS = 1 + SLOTS * 2;

/** The XPM colour lines for the field (fixed, so they can be cached). */
let paletteHeader: string | null = null;
function header(): string {
  if (paletteHeader !== null) return paletteHeader;
  const lines: string[] = [". c none"];
  for (let slot = 0; slot < SLOTS; slot++) {
    const full = slotColor(slot);
    lines.push(LETTERS.charAt(paletteIndex(slot, false)) + " c " + scale(full, FRESH));
    lines.push(LETTERS.charAt(paletteIndex(slot, true)) + " c " + scale(full, DIM));
  }
  paletteHeader = lines.join("\n");
  return paletteHeader;
}

/** First occupied row of a column (RAIN_H when empty). */
function top(r: Rain, x: number): number {
  return RAIN_H - r.height[x];
}

/**
 * Drop one grain for a chat message: one pixel in the chatter's colour (grey when none), or a 2x2
 * near-white grain for a mention or a first-timer (`big`). Skipped when too many are in the air.
 */
export function addDrop(r: Rain, color: string | null, big = false): void {
  r.dropped++;
  const slot = big ? WHITE : colorSlot(color);
  const size = big ? 2 : 1;
  if (r.falling.length + size * size > MAX_FALLING) return;
  const x = Math.floor(random(r) * (RAIN_W - size + 1));
  if (top(r, x) < size || top(r, x + size - 1) < size) return; // that column is full to the top
  for (let dy = 0; dy < size; dy++) {
    for (let dx = 0; dx < size; dx++) {
      r.falling.push({ x: x + dx, y: dy, slot, born: r.ticks });
      r.count++;
    }
  }
}

function settle(r: Rain, g: Grain): void {
  const h = r.height[g.x];
  if (h >= RAIN_H) {
    r.count--;
    return;
  }
  const i = g.x * RAIN_H + h;
  r.slot[i] = g.slot;
  r.born[i] = g.born;
  r.height[g.x] = h + 1;
  r.dirty[RAIN_H - 1 - h] = 1;
}

/** The bottom grain of a column sinks away; the column drops by one. */
function sink(r: Rain, x: number): void {
  const h = r.height[x];
  const base = x * RAIN_H;
  for (let k = 1; k < h; k++) {
    r.slot[base + k - 1] = r.slot[base + k];
    r.born[base + k - 1] = r.born[base + k];
  }
  r.height[x] = h - 1;
  r.count--;
  for (let y = RAIN_H - h; y < RAIN_H; y++) r.dirty[y] = 1;
}

/** One step: grains in the air fall or slide, old columns sink. */
function tick(r: Rain): void {
  r.ticks++;
  const falling = r.falling;
  for (let n = falling.length - 1; n >= 0; n--) {
    const g = falling[n];
    if (g.y + 1 < top(r, g.x)) {
      g.y++;
      continue;
    }
    // Sand: slide down-left or down-right when that spot is free, else come to rest.
    const first = random(r) < 0.5 ? -1 : 1;
    let moved = false;
    for (let k = 0; k < 2 && !moved; k++) {
      const nx = g.x + (k === 0 ? first : -first);
      if (nx >= 0 && nx < RAIN_W && g.y + 1 < top(r, nx)) {
        g.x = nx;
        g.y++;
        moved = true;
      }
    }
    if (moved) continue;
    settle(r, g);
    falling.splice(n, 1);
  }

  // Fuller fields sink sooner, so a busy chat never fills the screen.
  let settled = 0;
  for (let x = 0; x < RAIN_W; x++) settled += r.height[x];
  const fill = settled / (RAIN_W * RAIN_H);
  const pressure = fill > 0.3 ? 0.25 : fill > 0.15 ? 0.5 : 1;
  const sinkTicks = (SINK_AFTER_MS * pressure) / TICK_MS;
  for (let x = 0; x < RAIN_W; x++) {
    if (r.height[x] === 0) continue;
    if (r.ticks - r.born[x * RAIN_H] > sinkTicks && random(r) < SINK_CHANCE) sink(r, x);
  }
  if (r.ticks % DIM_REFRESH_TICKS === 0) for (let y = 0; y < RAIN_H; y++) if (r.dirty[y] === 0 && r.rows[y] !== EMPTY_ROW) r.dirty[y] = 1;
}

/** Advance the field by `dtMs` of time. */
export function stepRain(r: Rain, dtMs: number): void {
  r.carryMs += Math.max(0, dtMs);
  let n = Math.floor(r.carryMs / TICK_MS);
  r.carryMs -= n * TICK_MS;
  if (n > MAX_TICKS_PER_STEP) n = MAX_TICKS_PER_STEP;
  if (r.count === 0) return;
  for (let k = 0; k < n; k++) tick(r);
}

function letter(r: Rain, slot: number, born: number): string {
  return LETTERS.charAt(paletteIndex(slot, (r.ticks - born) * TICK_MS > DIM_AFTER_MS));
}

/** Rebuild the settled part of row y. */
function buildRow(r: Rain, y: number): string {
  const k = RAIN_H - 1 - y; // stack level shown on this row
  let row = "";
  for (let x = 0; x < RAIN_W; x++) {
    if (r.height[x] > k) {
      const i = x * RAIN_H + k;
      row += letter(r, r.slot[i], r.born[i]);
    } else row += ".";
  }
  return row;
}

function put(row: string, x: number, c: string): string {
  return row.slice(0, x) + c + row.slice(x + 1);
}

/** A few extra pixels drawn on top of the field (the LIVE dot), colour "#RRGGBB". */
export interface Overlay {
  readonly x: number;
  readonly y: number;
  readonly color: string;
}

/** The field as XPM2 text (72x16, at most 32 colours: 29 for grains, up to 3 for overlays). */
export function rainXpm(r: Rain, overlay: readonly Overlay[] = []): string {
  for (let y = 0; y < RAIN_H; y++) {
    if (r.dirty[y] === 0) continue;
    r.rows[y] = buildRow(r, y);
    r.dirty[y] = 0;
  }
  const rows = r.rows.slice();
  for (const g of r.falling) rows[g.y] = put(rows[g.y], g.x, letter(r, g.slot, g.born));
  const extraLetters = "HIJ";
  const extras: string[] = [];
  for (const o of overlay) {
    if (o.x < 0 || o.x >= RAIN_W || o.y < 0 || o.y >= RAIN_H) continue;
    let idx = extras.indexOf(o.color);
    if (idx < 0) {
      if (extras.length >= extraLetters.length) continue;
      extras.push(o.color);
      idx = extras.length - 1;
    }
    rows[o.y] = put(rows[o.y], o.x, extraLetters.charAt(idx));
  }
  let extraLines = "";
  for (let k = 0; k < extras.length; k++) extraLines += "\n" + extraLetters.charAt(k) + " c " + extras[k];
  const colors = RAIN_COLORS + extras.length;
  return "! XPM2\n" + RAIN_W + " " + RAIN_H + " " + colors + " 1\n" + header() + extraLines + "\n" + rows.join("\n");
}
