// The front display (72x16 colour LEDs, facing the webcam). Pure: frontScene(view, nowMs) returns
// the elements for one frame. Never shows viewer-typed text: names, amounts and art only.
//
// Slots (ids are stable, the type of an id never changes):
//   f.bg    xpm 72x16  rain field when idle, effects layer (flash, border, sparkles) on cards
//   f.icon  xpm 16x16  card icon / splash logo
//   f.l1    text       name row (cards) or title (splash)
//   f.pre / f.big / f.unit   text  amount row: small prefix, big number, small unit
//   f.l2    text       second line of the splash (channel)
//   f.badge.box rect + f.badge text   "+N" more cards waiting
//   f.mark  text       "DEMO" marker on the idle field
//   f.band  rect       tier 5 colour wipe
//   f.cover rect + f.edge rect        entrance wipe from the left

import type { CardKind, FrontCard, Tier } from "../core/types.ts";
import { CAP, FRONT_H, FRONT_W, fit, rect, text, textWidth, thousands, type El, type Font, type Scene } from "./el.ts";
import { cardShade, iconXpm, LOGO_SHADE, scale, type Shade } from "./icons.ts";
import { rainXpm, type Overlay, type Rain } from "./rain.ts";

export type FrontMode = "live" | "demo" | "offline";

/** What the front needs for one frame. The app builds it from the model. */
export interface FrontView {
  /** The card on screen, or null for the idle field. */
  readonly card: FrontCard | null;
  /** ms since this card was first shown: drives the entrance, effects and the gift count roll. */
  readonly cardAgeMs: number;
  /** Cards waiting behind this one; shown as a "+N" badge when above 0. */
  readonly waiting: number;
  /**
   * Optional odometer for a gift bomb whose count grew while shown: the count before the change and
   * ms since it changed. Without it a gift card counts up from 1 as it enters.
   */
  readonly rollFrom?: number;
  readonly rollAgeMs?: number;
  /** The chat rain field (idle look). */
  readonly rain: Rain;
  /** "demo" shows a DEMO marker; "live" shows a small dot while chat is active. */
  readonly mode: FrontMode;
  /** Chat arrived recently (the app decides, e.g. a message in the last 60 s). */
  readonly chatActive: boolean;
  /** Channel login, for the "no chat yet" splash. "" in demo. */
  readonly channel: string;
  /** False until the first chat message: shows the "CHAT TAP" splash instead of an empty field. */
  readonly hasChat: boolean;
  /**
   * "Facing me" placement: the front faces the streamer, not the camera, and shows the selected
   * queue item between cards. Null (or absent) keeps the camera-safe idle field.
   */
  readonly ticker?: Ticker | null;
}

/** One queue item for the front when the bar faces the streamer. Text is already cleaned. */
export interface Ticker {
  /** Icon: the paid event's kind, "mod", "first", or "logo" for mentions and highlights. */
  readonly icon: CardKind | "logo";
  readonly tier: Tier;
  /** Short tag such as "1.5K", "14M", "MOD", "YOU". */
  readonly tag: string;
  readonly name: string;
  /** Message or description; "" when none. */
  readonly text: string;
  /** Other items in the queue, shown as "+N". */
  readonly others: number;
}

/** Entrance wipe length. At ~8 fps that is 3 frames. */
export const WIPE_MS = 300;
/** Tier 2+ flash: one frame right after the wipe. */
const FLASH_MS = 125;
/** Tier 5 colour band sweep, after the entrance. */
const BAND_MS = 700;
/** Frames run at this pace during card animations; the app may redraw at 1 fps once settled. */
export const ANIM_FRAME_MS = 125;

const NAME_COLOR = "#F4F4F4";
const BADGE_COLOR = "#B0B0B0";
const MARK_COLOR = "#6A6A6A";
const LIVE_DOT = "#3CC878";

/** Text area to the right of the icon. */
const TEXT_X = 19;
const TEXT_W = FRONT_W - TEXT_X;
/** Name scroll speed, px per minute (firmware-side scrolling). */
const SCROLL_RATE = 900;

// Vertical placement: name caps on rows 1..5 (small), amount caps on rows 8..14 (bold).
const NAME_Y = 1 - CAP.small.top;
const BIG_Y = 8 - CAP.bold.top;
/** A small-font piece sharing the bold baseline. */
const SMALL_ON_BIG_Y = BIG_Y + CAP.bold.top + CAP.bold.height - CAP.small.top - CAP.small.height;
// One centred line (names off, greetings): bold caps on rows 4..10.
const ONE_Y = 4 - CAP.bold.top;
const SMALL_ON_ONE_Y = ONE_Y + CAP.bold.top + CAP.bold.height - CAP.small.top - CAP.small.height;

export function frontScene(view: FrontView, nowMs: number): Scene {
  if (view.card !== null) return { elements: cardScene(view, view.card) };
  if (view.ticker) return { elements: tickerScene(view.ticker) };
  return { elements: idleScene(view, nowMs) };
}

// ---- facing me: the selected queue item ----

const TICKER_TEXT = "#C8C8C8";
const TICKER_POS = "#8A8A8A";

function tickerScene(t: Ticker): El[] {
  const shade = t.icon === "logo" ? LOGO_SHADE : cardShade(t.icon, t.tier);
  const out: El[] = [{ id: "f.icon", type: "xpmbitmap", data: iconXpm(t.icon, shade), x: 0, y: 0, align: "top_left", z_index: 1, display: "front" }];
  // "+N": the other items waiting, as on the cards.
  const pos = t.others > 0 ? "+" + t.others : "";
  const posW = pos === "" ? 0 : textWidth(pos, "tiny") + 2;
  const tag = t.tag === "" ? "" : t.tag + " ";
  const tagW = textWidth(tag, "small");
  if (tag !== "") out.push(text("f.pre", TEXT_X, NAME_Y, tag, { font: "small", color: shade.light, z: 2 }));
  // Only the message scrolls; two moving lines are hard to read, so the name is cut to fit.
  out.push(text("f.l1", TEXT_X + tagW, NAME_Y, fit(t.name.toUpperCase(), TEXT_W - tagW - posW, "small"), { font: "small", color: NAME_COLOR, z: 2 }));
  if (t.text !== "") {
    const w = textWidth(t.text, "small");
    out.push(
      text("f.l2", TEXT_X, 10 - CAP.small.top, t.text, {
        font: "small",
        color: TICKER_TEXT,
        z: 2,
        ...(w > TEXT_W ? { width: TEXT_W, scrollRate: SCROLL_RATE } : {}),
      }),
    );
  }
  if (pos !== "") {
    out.push(rect("f.badge.box", FRONT_W - posW, 0, posW, 7, { color: "#000000", z: 3 }));
    out.push(text("f.badge", FRONT_W, 0, pos, { font: "tiny", color: TICKER_POS, align: "top_right", z: 4 }));
  }
  return out;
}

// ---- idle ----

function idleScene(view: FrontView, nowMs: number): El[] {
  if (!view.hasChat && view.rain.count === 0) return splash(view);
  const overlay: Overlay[] = [];
  if (view.mode === "live" && view.chatActive) {
    // A steady 2x2 dot; it breathes slightly every 2 s so the camera sees it is live, calmly.
    const color = Math.floor(nowMs / 2000) % 2 === 0 ? LIVE_DOT : scale(LIVE_DOT, 0.7);
    for (const [x, y] of [[70, 0], [71, 0], [70, 1], [71, 1]]) overlay.push({ x, y, color });
  }
  const out: El[] = [{ id: "f.bg", type: "xpmbitmap", data: rainXpm(view.rain, overlay), x: 0, y: 0, align: "top_left", z_index: 0, display: "front" }];
  if (view.mode === "demo") {
    out.push(text("f.mark", FRONT_W, 0, "DEMO", { font: "tiny", color: MARK_COLOR, align: "top_right", z: 2 }));
  }
  return out;
}

function splash(view: FrontView): El[] {
  const line2 = view.mode === "demo" || view.channel === "" ? "DEMO" : view.channel.toUpperCase();
  const out: El[] = [
    { id: "f.icon", type: "xpmbitmap", data: iconXpm("logo", LOGO_SHADE), x: 0, y: 0, align: "top_left", z_index: 1, display: "front" },
    text("f.l1", TEXT_X, 1 - CAP.bold.top, "CHAT TAP", { font: "bold", color: NAME_COLOR, z: 2 }),
  ];
  const w = textWidth(line2, "small");
  out.push(
    text("f.l2", TEXT_X, 10 - CAP.small.top, line2, {
      font: "small",
      color: LOGO_SHADE.light,
      z: 2,
      ...(w > TEXT_W ? { width: TEXT_W, scrollRate: SCROLL_RATE } : {}),
    }),
  );
  return out;
}

// ---- cards ----

interface Amount {
  pre: string;
  big: string;
  unit: string;
}

/** Row 2 for a card: "1,000 BITS", "x20 GIFTS", "NEW SUB" / "12 MONTHS", "RAID 250". */
export function amountParts(card: FrontCard, shown: number): Amount {
  switch (card.kind) {
    case "cheer":
      return { pre: "", big: thousands(shown), unit: shown === 1 ? " BIT" : " BITS" };
    case "sub":
      return card.amount <= 1 ? { pre: "", big: "NEW SUB", unit: "" } : { pre: "", big: thousands(shown), unit: " MONTHS" };
    case "gift":
      return card.amount <= 1 ? { pre: "", big: "GIFT SUB", unit: "" } : { pre: "", big: "x" + thousands(shown), unit: " GIFTS" };
    case "raid":
      return { pre: "RAID ", big: thousands(shown), unit: "" };
    case "mod":
    case "focus":
      return card.amount > 0 ? { pre: "", big: "+" + thousands(shown), unit: " WAITING" } : { pre: "", big: "", unit: "" };
    default:
      return { pre: "", big: "", unit: "" };
  }
}

/** The number to show this frame: gift counts roll up like an odometer. */
export function shownAmount(view: FrontView, card: FrontCard): number {
  if (card.kind !== "gift" || card.amount <= 1) return card.amount;
  const from = view.rollFrom ?? 1;
  const age = view.rollFrom !== undefined ? view.rollAgeMs ?? 0 : view.cardAgeMs - WIPE_MS;
  const delta = card.amount - from;
  if (delta <= 0) return card.amount;
  const length = Math.min(1500, 80 * delta + 300);
  const t = Math.max(0, Math.min(1, age / length));
  const eased = 1 - (1 - t) * (1 - t);
  return Math.round(from + delta * eased);
}

function pieceWidth(a: Amount, bigFont: Font): number {
  return textWidth(a.pre, "small") + textWidth(a.big, bigFont) + textWidth(a.unit, "small") - 1;
}

/** Bold when it fits, else condensed, else the unit is dropped. */
function fitAmount(a: Amount, maxW: number): { a: Amount; font: Font } {
  if (pieceWidth(a, "bold") <= maxW) return { a, font: "bold" };
  if (pieceWidth(a, "condensed") <= maxW) return { a, font: "condensed" };
  return { a: { ...a, unit: "" }, font: "condensed" };
}

function cardScene(view: FrontView, card: FrontCard): El[] {
  const shade = cardShade(card.kind, card.tier);
  const age = view.cardAgeMs;
  const out: El[] = [];
  const named = card.name !== "";
  const name = card.name.toUpperCase();
  const amount = amountParts(card, shownAmount(view, card));
  const badge = view.waiting > 0 ? "+" + view.waiting : "";
  const badgeW = badge === "" ? 0 : textWidth(badge, "tiny") + 2;

  // Where the text sits, so the effects can keep clear of it: [x0, x1) per row band.
  let textEnd = TEXT_X;
  let iconX = 0;
  const texts: El[] = [];
  const greeting = card.kind === "first" || card.kind === "thanks";
  // The focus notice has no name: its first row is a fixed greeting.
  const rowOne = card.kind === "focus" ? "WHILE AWAY" : name;
  const twoRows = (named || card.kind === "focus") && !greeting && amount.big !== "";

  if (greeting) {
    const word =
      card.kind === "first" ? (named ? "HI" : "WELCOME") : named ? "TY" : card.amount > 1 ? "TY ALL!" : "THANK YOU";
    const wordW = textWidth(word + " ", "bold");
    const room = FRONT_W - TEXT_X - wordW - (badgeW > 0 ? badgeW + 1 : 0);
    if (named && textWidth(name, "bold") - 1 <= room) {
      // Short names: one bold line, "HI NAME" / "TY NAME".
      texts.push(text("f.pre", TEXT_X, ONE_Y, word, { font: "bold", color: shade.light, z: 2 }));
      texts.push(nameText("f.l1", TEXT_X + wordW, ONE_Y, name, "bold", room));
      textEnd = Math.min(FRONT_W, TEXT_X + wordW + textWidth(name, "bold"));
    } else if (named) {
      // Longer names: the greeting on row 1, the name on row 2 (bold if it fits, else small, else scrolling).
      const long = card.kind === "first" ? "HELLO" : "THANK YOU";
      const room2 = TEXT_W;
      const nameFont: Font = textWidth(name, "bold") - 1 <= room2 ? "bold" : "small";
      texts.push(text("f.pre", TEXT_X, NAME_Y, long, { font: "small", color: shade.light, z: 2 }));
      texts.push(nameText("f.l1", TEXT_X, nameFont === "bold" ? BIG_Y : SMALL_ON_BIG_Y, name, nameFont, room2));
      textEnd = Math.min(FRONT_W, TEXT_X + Math.max(textWidth(long, "small"), textWidth(name, nameFont)));
    } else {
      // Names off: icon + one word, centred. Bold, or condensed when bold is too wide.
      const room1 = FRONT_W - 19 - badgeW;
      const font: Font = textWidth(word, "bold") - 1 <= room1 ? "bold" : "condensed";
      const w = 16 + 3 + textWidth(word, font) - 1;
      iconX = Math.max(0, Math.floor((FRONT_W - badgeW - w) / 2));
      texts.push(text("f.pre", iconX + 19, ONE_Y, word, { font, color: shade.light, z: 2 }));
      textEnd = iconX + w;
    }
  } else if (twoRows) {
    const room = TEXT_W - (badgeW > 0 ? badgeW + 1 : 0);
    texts.push(nameText("f.l1", TEXT_X, NAME_Y, rowOne, "small", room));
    const { a, font } = fitAmount(amount, TEXT_W);
    textEnd = Math.min(FRONT_W, TEXT_X + Math.max(textWidth(rowOne, "small"), pieceWidth(a, font)));
    pushAmount(texts, a, font, TEXT_X, BIG_Y, SMALL_ON_BIG_Y, shade);
  } else {
    // Names off (or a card with nothing else): icon + amount, centred as one group.
    const label = amount.big !== "" ? amount : { pre: "", big: name !== "" ? name : card.kind.toUpperCase(), unit: "" };
    const { a, font } = fitAmount(label, FRONT_W - 19 - badgeW);
    const w = 16 + 3 + pieceWidth(a, font);
    iconX = Math.max(0, Math.floor((FRONT_W - badgeW - w) / 2));
    pushAmount(texts, a, font, iconX + 19, ONE_Y, SMALL_ON_ONE_Y, shade);
    textEnd = iconX + w;
  }

  const fx = fxLayer(card.tier, age, iconX, textEnd, shade);
  if (fx !== null) out.push(fx);
  out.push({ id: "f.icon", type: "xpmbitmap", data: iconXpm(card.kind, shade), x: iconX, y: 0, align: "top_left", z_index: 1, display: "front" });
  for (const t of texts) out.push(t);

  if (badge !== "") {
    out.push(rect("f.badge.box", FRONT_W - badgeW, 0, badgeW, 7, { color: "#000000", z: 3 }));
    out.push(text("f.badge", FRONT_W, 0, badge, { font: "tiny", color: BADGE_COLOR, align: "top_right", z: 4 }));
  }

  // Tier 5: a bright band sweeps across once after the entrance.
  if (card.tier === 5 && age >= WIPE_MS && age < WIPE_MS + BAND_MS) {
    const t = (age - WIPE_MS) / BAND_MS;
    const x = Math.round(-12 + t * (FRONT_W + 12));
    out.push(rect("f.band", Math.max(0, x), 0, Math.min(12, 12 + x, FRONT_W - Math.max(0, x)), FRONT_H, { color: shade.light, z: 6 }));
  }

  // Entrance: a short wipe from the left with a bright leading edge.
  if (age < WIPE_MS) {
    const reveal = Math.max(0, Math.min(FRONT_W, Math.round((FRONT_W * age) / WIPE_MS)));
    out.push(rect("f.cover", reveal, 0, FRONT_W - reveal, FRONT_H, { color: "#000000", z: 8 }));
    if (reveal >= 2) out.push(rect("f.edge", reveal - 2, 0, 2, FRONT_H, { color: shade.light, z: 9 }));
  }
  return out;
}

function nameText(id: string, x: number, y: number, name: string, font: Font, room: number): El {
  const fits = textWidth(name, font) - 1 <= room;
  return text(id, x, y, name, {
    font,
    color: NAME_COLOR,
    z: 2,
    ...(fits ? {} : { width: room, scrollRate: SCROLL_RATE }),
  });
}

function pushAmount(out: El[], a: Amount, font: Font, x: number, bigY: number, smallY: number, shade: Shade): void {
  let cx = x;
  if (a.pre !== "") {
    out.push(text("f.unit", cx, smallY, a.pre, { font: "small", color: shade.light, z: 2 }));
    cx += textWidth(a.pre, "small");
  }
  if (a.big !== "") {
    out.push(text("f.big", cx, bigY, a.big, { font, color: shade.main, z: 2 }));
    cx += textWidth(a.big, font);
  }
  if (a.unit !== "") {
    out.push(text("f.unit", cx, smallY, a.unit, { font: "small", color: shade.light, z: 2 }));
  }
}

// ---- tier effects, drawn into one 72x16 bitmap under the text ----
// Built row by row as strings: the bar's JS runtime is slow, so no per-pixel grids.

/** Deterministic 0..1 noise from integers. */
function hash(a: number, b: number): number {
  let h = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b + 0x632be59b, 0xc2b2ae35);
  h ^= h >>> 13;
  h = Math.imul(h, 0x27d4eb2f);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

function repeat(c: string, n: number): string {
  return new Array(n + 1).join(c);
}

const FLASH = repeat("d", FRONT_W);
const INNER = repeat(".", FRONT_W - 2);

function put(row: string, x: number, c: string): string {
  if (x < 0 || x >= FRONT_W) return row;
  return row.slice(0, x) + c + row.slice(x + 1);
}

/** Position of a border pixel along the outer ring, clockwise from the top left. */
function ringIndex(x: number, y: number): number {
  if (y === 0) return x;
  if (x === FRONT_W - 1) return FRONT_W - 1 + y;
  if (y === FRONT_H - 1) return FRONT_W - 1 + FRONT_H - 1 + (FRONT_W - 1 - x);
  return 2 * (FRONT_W - 1) + FRONT_H - 1 + (FRONT_H - 1 - y);
}

/** The effects layer for a card, or null when the tier has none (tier 1). */
function fxLayer(tier: Tier, age: number, iconX: number, textEnd: number, shade: Shade): El | null {
  if (tier < 2) return null;
  const settled = age >= WIPE_MS;
  const rows: string[] = [];

  if (settled && age < WIPE_MS + FLASH_MS) {
    // Tier 2+: one flash frame right after the entrance.
    for (let y = 0; y < FRONT_H; y++) rows.push(FLASH);
  } else if (tier <= 3) {
    // A calm 1 px frame in the dark tier colour.
    const edge = repeat("c", FRONT_W);
    rows.push(edge);
    for (let y = 1; y < FRONT_H - 1; y++) rows.push("c" + INNER + "c");
    rows.push(edge);
  } else {
    // Marching border: 3 on, 3 off, one step per frame. Tier 5 breathes between two colours.
    const step = Math.floor(age / ANIM_FRAME_MS);
    const on = tier === 5 && Math.floor(age / 700) % 2 === 1 ? "b" : "a";
    const at = (x: number, y: number) => ((((ringIndex(x, y) - step) % 6) + 6) % 6 < 3 ? on : "c");
    let topRow = "";
    let bottomRow = "";
    for (let x = 0; x < FRONT_W; x++) {
      topRow += at(x, 0);
      bottomRow += at(x, FRONT_H - 1);
    }
    rows.push(topRow);
    for (let y = 1; y < FRONT_H - 1; y++) rows.push(at(0, y) + INNER + at(FRONT_W - 1, y));
    rows.push(bottomRow);
  }

  // Tier 3+: sparkles in the free space right of the text and left of a centred icon.
  if (tier >= 3 && settled) {
    const zones: Array<[number, number]> = [];
    if (FRONT_W - textEnd >= 5) zones.push([textEnd + 2, FRONT_W - 3]);
    if (iconX >= 5) zones.push([2, iconX - 3]);
    const count = tier === 3 ? 2 : 3;
    for (let k = 0; k < count && zones.length > 0; k++) {
      const period = 900 + k * 230;
      const cycle = Math.floor((age + k * 400) / period);
      const phase = ((age + k * 400) % period) / period;
      const zone = zones[(k + cycle) % zones.length];
      const x = Math.round(zone[0] + hash(k, cycle) * Math.max(0, zone[1] - zone[0]));
      const y = 3 + Math.round(hash(cycle, k + 7) * (FRONT_H - 7));
      if (phase < 0.25 || phase > 0.85) rows[y] = put(rows[y], x, "b");
      else if (phase < 0.6) {
        rows[y] = put(put(put(rows[y], x - 1, "b"), x, "w"), x + 1, "b");
        rows[y - 1] = put(rows[y - 1], x, "b");
        rows[y + 1] = put(rows[y + 1], x, "b");
      }
    }
  }

  const palette = "! XPM2\n" + FRONT_W + " " + FRONT_H + " 6 1\n. c none\na c " + shade.main + "\nb c " + shade.light + "\nc c " + shade.dark + "\nd c " + scale(shade.main, 0.3) + "\nw c #FFFFFF\n";
  return { id: "f.bg", type: "xpmbitmap", data: palette + rows.join("\n"), x: 0, y: 0, align: "top_left", z_index: 0, display: "front" };
}

/** Every id the front can draw, for a full clear. */
export const FRONT_IDS = ["f.bg", "f.icon", "f.l1", "f.l2", "f.pre", "f.big", "f.unit", "f.badge.box", "f.badge", "f.mark", "f.band", "f.cover", "f.edge"];

