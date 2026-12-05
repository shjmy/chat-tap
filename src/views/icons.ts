// Pixel art for the front cards, as XPM2 text. Art is drawn at 8x8 and sent at 2x (16x16), so no key
// shape is a 1 px stroke on the LEDs. Pure: no device calls.
//
// Art letters: "." transparent, "a" main colour, "b" light, "c" dark, "w" near white,
// "f" flame amber, "k" black (LED off). Each icon picks its own colours through a Shade.

import { tierColor } from "../core/tiers.ts";
import type { CardKind, Tier } from "../core/types.ts";

/** Main, light and dark versions of one colour, "#RRGGBB". */
export interface Shade {
  readonly main: string;
  readonly light: string;
  readonly dark: string;
}

/** Colours for cards that are not about money. */
export const KIND_MAIN: Partial<Record<CardKind, string>> = {
  first: "#7CE05A", // sprout green
  thanks: "#FF7AA8", // heart pink
  mod: "#FFB02E", // warning amber
  focus: "#8CB4FF", // calm periwinkle for the "+N while you focused" notice
  credits: "#FFC83C", // marquee gold for the end credits
};

export function mix(a: string, b: string, t: number): string {
  const pa = parseHex(a);
  const pb = parseHex(b);
  const out = [0, 1, 2].map((i) => Math.round(pa[i] + (pb[i] - pa[i]) * t));
  return toHex(out[0], out[1], out[2]);
}

export function scale(color: string, k: number): string {
  const p = parseHex(color);
  return toHex(
    Math.min(255, Math.round(p[0] * k)),
    Math.min(255, Math.round(p[1] * k)),
    Math.min(255, Math.round(p[2] * k)),
  );
}

export function parseHex(color: string): [number, number, number] {
  const h = color.charAt(0) === "#" ? color.slice(1) : color;
  const n = parseInt(h.slice(0, 6), 16);
  if (h.length < 6 || isNaN(n)) return [128, 128, 128];
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function toHex(r: number, g: number, b: number): string {
  const two = (v: number) => {
    const s = Math.max(0, Math.min(255, v)).toString(16).toUpperCase();
    return s.length < 2 ? "0" + s : s;
  };
  return "#" + two(r) + two(g) + two(b);
}

function shadeOf(main: string): Shade {
  return { main, light: mix(main, "#FFFFFF", 0.45), dark: scale(main, 0.5) };
}

/** The tier's colours, from the shared table in src/core/tiers.ts. */
export function tierShade(tier: Tier): Shade {
  return shadeOf(tierColor(tier).slice(0, 7));
}

/** The colour a card's art and amount use: the tier colour for paid cards, a kind colour otherwise. */
export function cardShade(kind: CardKind, tier: Tier): Shade {
  const own = KIND_MAIN[kind];
  return own !== undefined ? shadeOf(own) : tierShade(tier);
}

// ---- art (8x8) ----

const GEM = [
  "........",
  ".bbwaaa.",
  "bwbbaaac",
  "bbbaaacc",
  ".bbaacc.",
  "..baac..",
  "...ac...",
  "........",
];

const STAR = [
  "...ba...",
  "...ba...",
  "bbbbaaac",
  ".bbbaac.",
  "..bbac..",
  ".bbaaac.",
  ".bb..ac.",
  ".b....c.",
];

const GIFT = [
  ".ww..ww.",
  "..wwww..",
  "bbbwwbbb",
  "aaawwaac",
  ".aawwac.",
  ".aawwac.",
  ".aawwac.",
  ".cccccc.",
];

const ROCKET = [
  "...ww...",
  "..wbaa..",
  "..bbaa..",
  "..bbac..",
  ".cbaacc.",
  ".c.ff.c.",
  "...ff...",
  "....f...",
];

const SPROUT = [
  "........",
  ".bb..aa.",
  "bbbb.aac",
  ".bbb.ac.",
  "...ba...",
  "...ba...",
  ".cccccc.",
  "..cccc..",
];

const HEART = [
  "........",
  ".bb..aa.",
  "bwbaaaaa",
  "bbaaaaac",
  ".aaaaac.",
  "..aaac..",
  "...ac...",
  "........",
];

const ALERT = [
  "...aa...",
  "..akka..",
  "..akka..",
  ".aakkaa.",
  ".aakkaa.",
  "aaaaaaaa",
  "aaakkaaa",
  "aaaaaaaa",
];

/** "+N while you focused": a bell. */
const BELL = [
  "...bb...",
  "..bbaa..",
  ".bbaaac.",
  ".bbaaac.",
  ".bbaaac.",
  "bbbaaacc",
  "........",
  "...ww...",
];

/** The idle splash's logo: a speech bubble. */
const BUBBLE = [
  ".bbbbbb.",
  "bbaaaaac",
  "bawawaac",
  "baaaaaac",
  ".accccc.",
  "..cc....",
  "..c.....",
  "........",
];

const ART: Record<CardKind | "logo", readonly string[]> = {
  cheer: GEM,
  sub: STAR,
  gift: GIFT,
  raid: ROCKET,
  first: SPROUT,
  thanks: HEART,
  mod: ALERT,
  focus: BELL,
  credits: HEART,
  logo: BUBBLE,
};

const FLAME = "#FFA040";
const NEAR_WHITE = "#F0F0F0";

/**
 * Build XPM2 text from rows of one-letter pixels and a palette letter -> "#RRGGBB" | "none".
 * Letters not in the palette must not appear. `scaleBy` repeats each pixel scaleBy x scaleBy times.
 */
export function makeXpm(rows: readonly string[], palette: Record<string, string>, scaleBy = 1): string {
  const letters = Object.keys(palette);
  const width = rows[0].length * scaleBy;
  const height = rows.length * scaleBy;
  const out: string[] = ["! XPM2", width + " " + height + " " + letters.length + " 1"];
  for (const l of letters) out.push(l + " c " + palette[l]);
  for (const row of rows) {
    let line = "";
    for (let i = 0; i < row.length; i++) {
      const ch = row.charAt(i);
      for (let k = 0; k < scaleBy; k++) line += ch;
    }
    for (let k = 0; k < scaleBy; k++) out.push(line);
  }
  return out.join("\n");
}

/** Only the letters an art actually uses, so the palette stays minimal. */
function paletteFor(rows: readonly string[], shade: Shade): Record<string, string> {
  const all: Record<string, string> = {
    ".": "none",
    a: shade.main,
    b: shade.light,
    c: shade.dark,
    w: NEAR_WHITE,
    f: FLAME,
    k: "#000000",
  };
  const used: Record<string, string> = {};
  for (const row of rows) for (let i = 0; i < row.length; i++) used[row.charAt(i)] = all[row.charAt(i)];
  return used;
}

const iconCache = new Map<string, string>();

/** A card's 16x16 icon (8x8 art at 2x). Cached: there are only a few kinds and shades. */
export function iconXpm(kind: CardKind | "logo", shade: Shade): string {
  const key = kind + shade.main;
  const known = iconCache.get(key);
  if (known !== undefined) return known;
  const rows = ART[kind];
  const data = makeXpm(rows, paletteFor(rows, shade), 2);
  if (iconCache.size > 48) iconCache.clear();
  iconCache.set(key, data);
  return data;
}

/** The logo shade for the idle splash (Twitch-ish purple, softened). */
export const LOGO_SHADE: Shade = shadeOf("#9C6BFF");
