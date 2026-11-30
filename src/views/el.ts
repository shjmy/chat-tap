// Element helpers shared by the front and back views. Pure: builds plain element objects for
// device.DisplayDraw, measures text with a small local width table, wraps text and diffs scenes.
// Every element always carries id, x, y, align, z_index and display, so a redraw fully replaces it.

export type Display = "front" | "back";
export type Font = "tiny" | "small" | "normal" | "condensed" | "bold" | "large" | "extra_large";
export type Align =
  | "top_left"
  | "top_mid"
  | "top_right"
  | "mid_left"
  | "center"
  | "mid_right"
  | "bottom_left"
  | "bottom_mid"
  | "bottom_right";

interface Base {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly align: Align;
  readonly z_index: number;
  readonly display: Display;
}

export interface TextEl extends Base {
  readonly type: "text";
  readonly text: string;
  readonly font: Font;
  readonly color: string;
  readonly width?: number;
  readonly scroll_rate?: number;
  readonly scroll_start_delay?: number;
  readonly scroll_repeat_delay?: number;
}

export interface RectEl extends Base {
  readonly type: "rectangle";
  readonly width: number;
  readonly height: number;
  readonly fill: "solid" | "none";
  readonly fill_colors: string[];
  readonly border_width: number;
  readonly border_color: string;
}

export interface XpmEl extends Base {
  readonly type: "xpmbitmap";
  readonly data: string;
}

/** An animation file in the app's package, played by the bar itself (25 frames a second). */
export interface AnimEl extends Base {
  readonly type: "animation";
  readonly path: string;
  readonly section: string;
  readonly loop: boolean;
  /** Start after the section that is playing ends, instead of cutting it off. */
  readonly await_previous_end: boolean;
  readonly opacity: number;
}

export type El = TextEl | RectEl | XpmEl | AnimEl;

/** A view's output: the elements to draw, in z order. Ids are stable per slot. */
export interface Scene {
  readonly elements: El[];
}

export const FRONT_W = 72;
export const FRONT_H = 16;
/** The back's right 12 px belong to the firmware's status bar. */
export const BACK_USABLE_W = 148;
export const BACK_H = 80;

// ---- colours ----

/** "#RRGGBB" or "#RRGGBBAA" to "#RRGGBBAA". */
export function rgba(hex: string): string {
  const h = hex.charAt(0) === "#" ? hex.slice(1) : hex;
  return "#" + (h.length >= 8 ? h.slice(0, 8) : h.slice(0, 6) + "FF").toUpperCase();
}

/** A grey level 0..255 as "#RRGGBBFF" (the back OLED is grey). */
export function grey(level: number): string {
  const v = Math.max(0, Math.min(255, Math.round(level)));
  const h = (v < 16 ? "0" : "") + v.toString(16).toUpperCase();
  return "#" + h + h + h + "FF";
}

// ---- builders ----

interface TextOpts {
  font?: Font;
  color?: string;
  align?: Align;
  z?: number;
  display?: Display;
  /** Box width; with scrollRate the firmware scrolls text that does not fit. */
  width?: number;
  /** Pixels per minute. */
  scrollRate?: number;
  scrollStartDelay?: number;
  scrollRepeatDelay?: number;
}

export function text(id: string, x: number, y: number, value: string, o: TextOpts = {}): TextEl {
  const el: TextEl = {
    id,
    type: "text",
    text: value,
    font: o.font ?? "small",
    color: rgba(o.color ?? "#FFFFFF"),
    x,
    y,
    align: o.align ?? "top_left",
    z_index: o.z ?? 1,
    display: o.display ?? "front",
  };
  if (o.width === undefined) return el;
  const scrolled: TextEl = { ...el, width: o.width };
  if (o.scrollRate === undefined) return scrolled;
  return {
    ...scrolled,
    scroll_rate: o.scrollRate,
    scroll_start_delay: o.scrollStartDelay ?? 1500,
    scroll_repeat_delay: o.scrollRepeatDelay ?? 2500,
  };
}

interface RectOpts {
  color?: string;
  border?: string;
  borderWidth?: number;
  filled?: boolean;
  z?: number;
  display?: Display;
}

export function rect(id: string, x: number, y: number, w: number, h: number, o: RectOpts = {}): RectEl {
  const filled = o.filled ?? true;
  return {
    id,
    type: "rectangle",
    x,
    y,
    width: Math.max(1, Math.round(w)),
    height: Math.max(1, Math.round(h)),
    fill: filled ? "solid" : "none",
    fill_colors: [rgba(o.color ?? "#FFFFFF")],
    border_width: o.borderWidth ?? 0,
    border_color: rgba(o.border ?? o.color ?? "#FFFFFF"),
    align: "top_left",
    z_index: o.z ?? 1,
    display: o.display ?? "front",
  };
}

export function xpm(id: string, x: number, y: number, data: string, o: { z?: number; display?: Display } = {}): XpmEl {
  return {
    id,
    type: "xpmbitmap",
    data,
    x,
    y,
    align: "top_left",
    z_index: o.z ?? 0,
    display: o.display ?? "front",
  };
}

// ---- text metrics ----
// Advance widths (including the 1 px gap) of printable ASCII 32..126 for each font, as one char per
// glyph: width = charCode - 48. Read from busy-lib's font maps; kept local so measuring costs no heap.
const ADVANCE: Record<Font, string> = {
  tiny: "32464552334424254444444444224444444444444445465545444566465353443444443342242644443444464444245",
  small: "22464552334423234344444444234444555555555245465555554546444333444444443442342644443434464444245",
  normal: "53466872334634456666666666234646866666666456586666666668666353655555555554454655554555666554346",
  condensed: "53466872334634455555555555234646866666666456586666666668666353655555555554454655554555666554346",
  bold: "54489982444734467777777777235757:777766775676:877777778;777464755666666665565866665666787665456",
  large: "63498:92446634467577777777235656:877877884777:887877888:8873636666666656644648666656566:6664248",
  extra_large: "436:9;:3557734368588888888335757<88887788578798888887899887464855888877885787988888878998876368",
};

/** Line height of each font in px. */
export const LINE: Record<Font, number> = {
  tiny: 6,
  small: 9,
  normal: 11,
  condensed: 11,
  bold: 11,
  large: 13,
  extra_large: 14,
};

/** Where capitals start (px below the element's top) and how tall they are. */
export const CAP: Record<Font, { top: number; height: number }> = {
  tiny: { top: 1, height: 4 },
  small: { top: 2, height: 5 },
  normal: { top: 2, height: 7 },
  condensed: { top: 2, height: 7 },
  bold: { top: 2, height: 7 },
  large: { top: 2, height: 9 },
  extra_large: { top: 2, height: 10 },
};

/** Width in px of `s` in `font` (trailing 1 px gap included, so subtract 1 for ink width). */
export function textWidth(s: string, font: Font): number {
  const table = ADVANCE[font];
  let w = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    w += c >= 32 && c <= 126 ? table.charCodeAt(c - 32) - 48 : 4;
  }
  return w;
}

/** How many leading characters of `s` fit in `maxPx` (one pass, no allocation). */
export function fitCount(s: string, maxPx: number, font: Font): number {
  const table = ADVANCE[font];
  let w = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    w += c >= 32 && c <= 126 ? table.charCodeAt(c - 32) - 48 : 4;
    if (w - 1 > maxPx) return i;
  }
  return s.length;
}

/** Cut `s` to fit `maxPx`, ending with "." when cut. */
export function fit(s: string, maxPx: number, font: Font): string {
  if (fitCount(s, maxPx, font) === s.length) return s;
  return s.slice(0, fitCount(s, maxPx - textWidth(".", font), font)) + ".";
}

/**
 * Word-wrap `s` into lines no wider than `maxPx`. The first line may be narrower (`firstPx`), for a
 * hanging indent. Words longer than a line are broken. At most `maxLines`; when text is left over,
 * the last line ends with "..". Widths are measured once per word (the bar's runtime is slow).
 */
export function wrap(s: string, maxPx: number, font: Font, maxLines: number, firstPx = maxPx): string[] {
  const lines: string[] = [];
  if (maxLines <= 0) return lines;
  const space = textWidth(" ", font);
  const words = s.split(" ");
  let line = "";
  let lineW = 0; // advance width of `line`, including the trailing 1 px gap
  let leftOver = false;
  for (let i = 0; i < words.length; i++) {
    let word = words[i];
    if (word === "") continue;
    let wordW = textWidth(word, font);
    for (;;) {
      const limit = lines.length === 0 ? firstPx : maxPx;
      const needed = line === "" ? wordW : lineW + space + wordW;
      if (needed - 1 <= limit) {
        line = line === "" ? word : line + " " + word;
        lineW = needed;
        break;
      }
      if (line !== "") {
        lines.push(line);
        line = "";
        lineW = 0;
      } else {
        // A single word wider than the line: break it.
        const n = Math.max(1, fitCount(word, limit, font));
        lines.push(word.slice(0, n));
        word = word.slice(n);
        wordW = textWidth(word, font);
        if (word === "") break;
      }
      if (lines.length === maxLines) {
        leftOver = true;
        break;
      }
    }
    if (leftOver) break;
  }
  if (!leftOver && line !== "") lines.push(line);
  if (leftOver) {
    const width = maxLines === 1 ? firstPx : maxPx;
    const last = lines[maxLines - 1];
    const keep = fitCount(last, width - textWidth("..", font), font);
    lines[maxLines - 1] = last.slice(0, keep).replace(/ +$/, "") + "..";
  }
  return lines;
}

/** 1234 -> "1,234". */
export function thousands(n: number): string {
  const s = String(Math.max(0, Math.floor(n)));
  let out = "";
  for (let i = 0; i < s.length; i++) {
    if (i > 0 && (s.length - i) % 3 === 0) out += ",";
    out += s.charAt(i);
  }
  return out;
}

/** Compact amounts for tight spots: 950, 1.2K, 12K, 1.5M. */
export function compact(n: number): string {
  if (n < 1000) return String(Math.max(0, Math.floor(n)));
  if (n < 10000) return (Math.floor(n / 100) / 10).toString().replace(/\.0$/, "") + "K";
  if (n < 1000000) return Math.floor(n / 1000) + "K";
  return (Math.floor(n / 100000) / 10).toString().replace(/\.0$/, "") + "M";
}

// ---- redraw diffing ----

/**
 * What to send to move the screen from `prev` to `next`: the elements that are new or changed, and
 * the ids that `prev` drew but `next` does not (clear them with DisplayClear element_ids).
 * Elements are compared by their JSON, so pass the previous frame's elements as drawn.
 */
export function diffScene(prev: readonly El[], next: readonly El[]): { draw: El[]; clear: string[] } {
  const before = new Map<string, string>();
  for (const el of prev) before.set(el.id, JSON.stringify(el));
  const draw: El[] = [];
  const seen = new Set<string>();
  for (const el of next) {
    seen.add(el.id);
    if (before.get(el.id) !== JSON.stringify(el)) draw.push(el);
  }
  const clear: string[] = [];
  for (const el of prev) if (!seen.has(el.id)) clear.push(el.id);
  return { draw, clear };
}

/** A front animation at the top of the stack (the card's text is drawn underneath). */
export function anim(id: string, path: string, section: string, loop: boolean, afterPrevious: boolean): AnimEl {
  return { id, type: "animation", path, section, loop, await_previous_end: afterPrevious, opacity: 100, x: 0, y: 0, align: "top_left", z_index: 8, display: "front" };
}
