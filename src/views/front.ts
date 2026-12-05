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

import { creditsPageAt, creditsPages, type CreditsPage, type CreditsRoll } from "../core/credits.ts";
import type { Animations, CardKind, FrontCard, Tier } from "../core/types.ts";
import { anim, CAP, FRONT_H, FRONT_W, fit, rect, text, textWidth, thousands, type El, type Font, type Scene } from "./el.ts";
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
  /** Animation style (setting `animations`). Absent = "hype". */
  readonly style?: StyleName;
  /** Set while the card is leaving: ms since the exit began. */
  readonly exitAgeMs?: number;
  /** The end-credits roll, for a "credits" card. */
  readonly credits?: CreditsRoll | null;
}

/** "hype": build-up, name first, count-up, sparks, exit. "still": cards cut in and out, no motion. */
export type StyleName = Animations;

/** One engine, a table of numbers per style. All times in ms. */
export interface Style {
  /** Charge line before the reveal, by tier (index 0 unused). Greetings never wait. */
  readonly anticipate: readonly number[];
  readonly entrance: "wipe" | "iris" | "cut";
  /** Icon lands with a 1 px overshoot and the name slides in and settles. */
  readonly settle: boolean;
  /** The name alone in the big font before the amount row appears. */
  readonly nameBeat: number;
  /** Bits, raid and month counts roll up. */
  readonly countUp: boolean;
  /** The amount lights up for a frame when it lands or ticks. */
  readonly punch: boolean;
  /** Tier 3+: sparks fly from the icon at the reveal. */
  readonly burst: boolean;
  readonly flash: boolean;
  readonly band: boolean;
  readonly march: boolean;
  readonly sparkles: boolean;
  /** The thank-you heart beats: 0 never, 1 twice on entry, 2 for the whole hold. */
  readonly heartbeat: 0 | 1 | 2;
  /** Tier 4+ icon hops 1 px about once a second. */
  readonly hop: boolean;
  readonly exit: "none" | "wipe" | "iris";
  /** Cards with a colour of their own play the bar's animation files (tools/make-anims.py) for the effects. */
  readonly fxFiles: boolean;
}

export const STYLES: Record<StyleName, Style> = {
  // Anticipation is capped at 400 ms so even a top-tier card shows within half a second.
  hype: { anticipate: [0, 0, 200, 300, 400, 400], entrance: "iris", settle: true, nameBeat: 1250, countUp: true, punch: true, burst: true, flash: true, band: true, march: true, sparkles: true, heartbeat: 1, hop: true, exit: "iris", fxFiles: true },
  still: { anticipate: [0, 0, 0, 0, 0, 0], entrance: "cut", settle: false, nameBeat: 0, countUp: false, punch: false, burst: false, flash: false, band: false, march: false, sparkles: false, heartbeat: 0, hop: false, exit: "none", fxFiles: false },
};

// ---- the bar's animation files (tools/make-anims.py writes them; the numbers here must match it) ----

/** The files play at 25 frames a second. */
export const FX_FRAME_MS = 40;
/** Build-up frames before the card opens, per file. */
export const FX_CHARGE: Record<string, number> = { t2: 5, t3: 8, t4: 10, t5: 10, thanks: 0, first: 0 };
/** Frames the opening takes after the build-up. */
const FX_OPEN_FRAMES = 8;
/** The "close" section's length. */
export const FX_CLOSE_MS = 14 * FX_FRAME_MS;
/** Until this card age the "enter" section is sent; after it, "idle" is queued behind it. */
const FX_QUEUE_IDLE_MS = 400;

/** The animation file for a card's colour, or null when the card has none (tier 1, mod and focus notices). */
export function fxName(card: FrontCard): string | null {
  if (card.kind === "thanks" || card.kind === "first") return card.kind;
  if (card.kind === "mod" || card.kind === "focus" || card.kind === "credits" || card.tier < 2) return null;
  return "t" + card.tier;
}

/** How long a card's exit runs; the app keeps the card on screen this long after it ends. */
export function exitMs(style: StyleName, card: FrontCard): number {
  const st = STYLES[style];
  if (st.fxFiles && fxName(card) !== null) return FX_CLOSE_MS;
  return st.exit === "none" ? 0 : st.exit === "wipe" ? 250 : 375;
}

/** The moments of a card's entrance: reveal starts at `a`, is complete at `r`, the amount row lands at `b`. */
function timeline(st: Style, card: FrontCard, beat: boolean): { a: number; r: number; b: number } {
  const file = st.fxFiles ? fxName(card) : null;
  if (file !== null) {
    const a = FX_CHARGE[file] * FX_FRAME_MS;
    const r = a + FX_OPEN_FRAMES * FX_FRAME_MS;
    return { a, r, b: r + (beat ? st.nameBeat : 0) };
  }
  const greeting = card.kind === "first" || card.kind === "thanks";
  const a = greeting ? 0 : st.anticipate[card.tier];
  const r = a + (st.entrance === "cut" ? 0 : st.entrance === "wipe" ? WIPE_MS : 250);
  return { a, r, b: r + (beat ? st.nameBeat : 0) };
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
  return rollAt(view, card, view.cardAgeMs - WIPE_MS, false).value;
}

interface Roll {
  value: number;
  /** The number changed since the previous frame. */
  ticking: boolean;
  /** First frame on the final number. */
  landed: boolean;
}

/** `age` is ms since the amount row appeared. With `countUp`, bits, raids and months roll from 0 too. */
function rollAt(view: FrontView, card: FrontCard, age: number, countUp: boolean): Roll {
  const still: Roll = { value: card.amount, ticking: false, landed: age >= 0 && age < ANIM_FRAME_MS };
  const gift = card.kind === "gift" && card.amount > 1;
  const counted = countUp && card.amount > 1 && (card.kind === "cheer" || card.kind === "raid" || card.kind === "sub");
  if (!gift && !counted) return still;
  const updated = gift && view.rollFrom !== undefined;
  const from = updated ? (view.rollFrom as number) : gift ? 1 : Math.round(card.amount / 10);
  const t0 = updated ? view.rollAgeMs ?? 0 : age;
  const delta = card.amount - from;
  if (delta <= 0) return still;
  const length = gift ? Math.min(1500, 80 * delta + 300) : 625;
  const at = (ms: number): number => {
    const t = Math.max(0, Math.min(1, ms / length));
    return Math.round(from + delta * (1 - (1 - t) * (1 - t)));
  };
  const value = at(t0);
  return { value, ticking: value !== at(t0 - ANIM_FRAME_MS), landed: t0 >= length && t0 < length + ANIM_FRAME_MS };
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
  if (card.kind === "credits") return creditsScene(view);
  const shade = cardShade(card.kind, card.tier);
  const age = view.cardAgeMs;
  const out: El[] = [];
  const named = card.name !== "";
  const name = card.name.toUpperCase();
  const st = STYLES[view.style ?? "hype"];
  const greeting = card.kind === "first" || card.kind === "thanks";
  const rowOne = card.kind === "focus" ? "WHILE AWAY" : name;
  const twoRows = (named || card.kind === "focus") && !greeting && amountParts(card, card.amount).big !== "";
  // Name beat: the name alone, big, before the amount row. Only when it fits without scrolling.
  const beatFont: Font | null =
    st.nameBeat > 0 && twoRows && named ? (textWidth(name, "bold") - 1 <= FRONT_W - 4 ? "bold" : textWidth(name, "condensed") - 1 <= FRONT_W - 4 ? "condensed" : null) : null;
  const tl = timeline(st, card, beatFont !== null);
  const inBeat = beatFont !== null && age < tl.b;
  const roll = rollAt(view, card, age - tl.b, st.countUp);
  const amount = amountParts(card, roll.value);
  // Settle: the name slides in from the right, overshoots 1 px, rests.
  const sinceR = age - tl.r;
  // (Before the reveal the card is covered, so there is nothing to slide yet.)
  const slide = !st.settle || sinceR < 0 || sinceR >= 2 * ANIM_FRAME_MS ? 0 : sinceR < ANIM_FRAME_MS ? 3 : -1;
  // A slide to the right only uses the free space, so the text never runs off the edge.
  const nudge = (s: string, font: Font, room: number): number => (slide > 0 ? Math.min(slide, Math.max(0, room - (textWidth(s, font) - 1))) : slide);
  const badge = view.waiting > 0 ? "+" + view.waiting : "";
  const badgeW = badge === "" ? 0 : textWidth(badge, "tiny") + 2;

  // Where the text sits, so the effects can keep clear of it: [x0, x1) per row band.
  let textEnd = TEXT_X;
  let iconX = 0;
  const texts: El[] = [];
  if (inBeat && beatFont !== null) {
    // The whole width, centred, no icon yet: who it is comes first.
    const half = Math.floor((FRONT_W - (textWidth(name, beatFont) - 1)) / 2);
    texts.push(text("f.l1", FRONT_W / 2 + Math.max(-half, Math.min(half, slide)), ONE_Y, name, { font: beatFont, color: NAME_COLOR, align: "top_mid", z: 2 }));
    textEnd = FRONT_W;
  } else if (greeting) {
    const word =
      card.kind === "first" ? (named ? "HI" : "WELCOME") : named ? "TY" : card.amount > 1 ? "TY ALL!" : "THANK YOU";
    const wordW = textWidth(word + " ", "bold");
    const room = FRONT_W - TEXT_X - wordW - (badgeW > 0 ? badgeW + 1 : 0);
    if (named && textWidth(name, "bold") - 1 <= room) {
      // Short names: one bold line, "HI NAME" / "TY NAME".
      texts.push(text("f.pre", TEXT_X, ONE_Y, word, { font: "bold", color: shade.light, z: 2 }));
      texts.push(nameText("f.l1", TEXT_X + wordW + nudge(name, "bold", room), ONE_Y, name, "bold", room));
      textEnd = Math.min(FRONT_W, TEXT_X + wordW + textWidth(name, "bold"));
    } else if (named) {
      // Longer names: the greeting on row 1, the name on row 2 (bold if it fits, else small, else scrolling).
      const long = card.kind === "first" ? "HELLO" : "THANK YOU";
      const room2 = TEXT_W;
      const nameFont: Font = textWidth(name, "bold") - 1 <= room2 ? "bold" : "small";
      texts.push(text("f.pre", TEXT_X, NAME_Y, long, { font: "small", color: shade.light, z: 2 }));
      texts.push(nameText("f.l1", TEXT_X + (nameFont === "bold" ? nudge(name, "bold", room2) : 0), nameFont === "bold" ? BIG_Y : SMALL_ON_BIG_Y, name, nameFont, room2));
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
    const fitsRow = textWidth(rowOne, "small") - 1 <= room;
    texts.push(nameText("f.l1", TEXT_X + (fitsRow && beatFont === null ? nudge(rowOne, "small", room) : 0), NAME_Y, rowOne, "small", room));
    // Fit by the final number so the row does not change font while it counts.
    const fitted = fitAmount(amountParts(card, card.amount), TEXT_W);
    const a = fitted.a.unit === "" ? { ...amount, unit: "" } : amount;
    const font = fitted.font;
    textEnd = Math.min(FRONT_W, TEXT_X + Math.max(textWidth(rowOne, "small"), pieceWidth(fitted.a, font)));
    // Punch: the number is near-white for the frame it lands (or ticks), and 1 px high on landing.
    const lit = st.punch && (roll.landed || roll.ticking);
    const big: Shade = lit ? { main: roll.landed ? "#FFFFFF" : shade.light, light: shade.light, dark: shade.dark } : shade;
    pushAmount(texts, a, font, TEXT_X, BIG_Y - (st.punch && roll.landed ? 1 : 0), SMALL_ON_BIG_Y, big, shade.light, textWidth(fitted.a.big, font));
  } else {
    // Names off (or a card with nothing else): icon + amount, centred as one group.
    const label = amount.big !== "" ? amount : { pre: "", big: name !== "" ? name : card.kind.toUpperCase(), unit: "" };
    const { a, font } = fitAmount(label, FRONT_W - 19 - badgeW);
    const w = 16 + 3 + pieceWidth(a, font);
    iconX = Math.max(0, Math.floor((FRONT_W - badgeW - w) / 2));
    pushAmount(texts, a, font, iconX + 19, ONE_Y, SMALL_ON_ONE_Y, shade);
    textEnd = iconX + w;
  }

  // Effects run on the reveal's clock; a gift count that lands sets the burst off again.
  const landAge = card.kind === "gift" && st.burst && view.rollFrom !== undefined ? (view.rollAgeMs ?? 0) - Math.min(1500, 80 * (card.amount - view.rollFrom) + 300) : -1;
  const sinceIcon = age - tl.b;
  const file = st.fxFiles ? fxName(card) : null;
  if (file === null) {
    const fx = fxLayer(card.tier, sinceR, landAge >= 0 ? landAge : sinceIcon, iconX, textEnd, shade, st);
    if (fx !== null) out.push(fx);
  }

  // Icon: drops in with a 1 px overshoot, hops on big tiers, and the thank-you heart beats.
  let iconY = 0;
  if (st.settle && beatFont !== null) iconY = sinceIcon < ANIM_FRAME_MS ? -2 : sinceIcon < 2 * ANIM_FRAME_MS ? 1 : 0;
  else if (st.settle && st.entrance !== "wipe") iconY = sinceR < 0 ? -2 : sinceR < ANIM_FRAME_MS ? 2 : 0;
  else if (st.settle) iconY = sinceR >= 0 && sinceR < ANIM_FRAME_MS ? 1 : 0;
  if (st.hop && card.tier >= 4 && sinceR > 1000 && sinceR % 1000 < ANIM_FRAME_MS) iconY = -1;
  let iconShade = shade;
  if (card.kind === "thanks" && st.heartbeat > 0 && sinceR >= 0 && (st.heartbeat === 2 || sinceR < 1000)) {
    const p = sinceR % 1000;
    if (p < ANIM_FRAME_MS || (p >= 2 * ANIM_FRAME_MS && p < 3 * ANIM_FRAME_MS)) iconShade = { main: shade.light, light: "#FFFFFF", dark: shade.main };
  }
  if (!inBeat) out.push({ id: "f.icon", type: "xpmbitmap", data: iconXpm(card.kind, iconShade), x: iconX, y: iconY, align: "top_left", z_index: 1, display: "front" });
  for (const t of texts) out.push(t);

  if (badge !== "") {
    out.push(rect("f.badge.box", FRONT_W - badgeW, 0, badgeW, 7, { color: "#000000", z: 3 }));
    out.push(text("f.badge", FRONT_W, 0, badge, { font: "tiny", color: BADGE_COLOR, align: "top_right", z: 4 }));
  }

  const exitAge = view.exitAgeMs;
  if (file !== null) {
    // The bar plays the effects over the card: build-up, opening, flash, sparks, the border, the exit.
    // One element per card, so a new card never reuses a finished one.
    const section = exitAge !== undefined ? "close" : age < FX_QUEUE_IDLE_MS ? "enter" : "idle";
    out.push(anim("f.fx." + card.id, "animations/fx_" + file + ".anim", section, section === "idle", section === "idle"));
    return out;
  }

  // Tier 5: a bright band sweeps across once after the entrance.
  if (st.band && card.tier === 5 && sinceR >= 0 && sinceR < BAND_MS) {
    const t = sinceR / BAND_MS;
    const x = Math.round(-12 + t * (FRONT_W + 12));
    out.push(rect("f.band", Math.max(0, x), 0, Math.min(12, 12 + x, FRONT_W - Math.max(0, x)), FRONT_H, { color: shade.light, z: 6 }));
  }

  if (exitAge !== undefined && st.exit !== "none") {
    // Exit. Wipe: black follows a bright edge left to right. Iris: closes to a line that shrinks away.
    if (st.exit === "wipe") {
      const gone = Math.min(FRONT_W, Math.round((FRONT_W * (exitAge + ANIM_FRAME_MS)) / 250));
      out.push(rect("f.cover", 0, 0, gone, FRONT_H, { color: "#000000", z: 8 }));
      if (gone < FRONT_W) out.push(rect("f.edge", gone, 0, 2, FRONT_H, { color: shade.light, z: 9 }));
    } else {
      const step = Math.floor(exitAge / ANIM_FRAME_MS);
      const h = step === 0 ? 4 : 7;
      out.push(rect("f.cover", 0, 0, FRONT_W, step >= 2 ? FRONT_H : h, { color: "#000000", z: 8 }));
      if (step < 2) out.push(rect("f.cover2", 0, FRONT_H - h, FRONT_W, h, { color: "#000000", z: 8 }));
      if (step === 2) out.push(rect("f.edge", 24, 7, 24, 2, { color: shade.light, z: 9 }));
    }
  } else if (age < tl.a) {
    // Anticipation: black, a dot that blinks (long waits only), then a line charging out from the centre.
    out.push(rect("f.cover", 0, 0, FRONT_W, FRONT_H, { color: "#000000", z: 8 }));
    const lineMs = 250;
    const left = tl.a - age;
    if (left > lineMs) {
      if (Math.floor(age / ANIM_FRAME_MS) % 2 === 0) out.push(rect("f.edge", 35, 7, 2, 2, { color: shade.main, z: 9 }));
    } else {
      const w = left > ANIM_FRAME_MS ? 20 : FRONT_W;
      out.push(rect("f.edge", (FRONT_W - w) / 2, 7, w, 2, { color: left > ANIM_FRAME_MS ? shade.main : shade.light, z: 9 }));
    }
  } else if (age < tl.r && st.entrance === "wipe") {
    // Entrance: a short wipe from the left with a bright leading edge.
    const reveal = Math.max(0, Math.min(FRONT_W, Math.round((FRONT_W * (age - tl.a)) / WIPE_MS)));
    out.push(rect("f.cover", reveal, 0, FRONT_W - reveal, FRONT_H, { color: "#000000", z: 8 }));
    if (reveal >= 2) out.push(rect("f.edge", reveal - 2, 0, 2, FRONT_H, { color: shade.light, z: 9 }));
  } else if (age < tl.r && st.entrance === "iris") {
    // Entrance: opens from the middle rows outwards, two frames.
    const h = age - tl.a < ANIM_FRAME_MS ? 5 : 2;
    out.push(rect("f.cover", 0, 0, FRONT_W, h, { color: "#000000", z: 8 }));
    out.push(rect("f.cover2", 0, FRONT_H - h, FRONT_W, h, { color: "#000000", z: 8 }));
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

function pushAmount(out: El[], a: Amount, font: Font, x: number, bigY: number, smallY: number, shade: Shade, unitColor = shade.light, bigW = textWidth(a.big, font)): void {
  let cx = x;
  if (a.pre !== "") {
    out.push(text("f.unit", cx, smallY, a.pre, { font: "small", color: unitColor, z: 2 }));
    cx += textWidth(a.pre, "small");
  }
  if (a.big !== "") {
    // Right-aligned inside its final width, so a rolling number grows leftwards and the unit stays put.
    // A gift count keeps its "x" in place instead.
    if (a.big.charAt(0) === "x") out.push(text("f.big", cx, bigY, a.big, { font, color: shade.main, z: 2 }));
    else out.push(text("f.big", cx + bigW - 1, bigY, a.big, { font, color: shade.main, align: "top_right", z: 2 }));
    cx += bigW;
  }
  if (a.unit !== "") {
    out.push(text("f.unit", cx, smallY, a.unit, { font: "small", color: unitColor, z: 2 }));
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
function fxLayer(tier: Tier, since: number, burstAge: number, iconX: number, textEnd: number, shade: Shade, st: Style): El | null {
  if (tier < 2 || (!st.flash && !st.march && tier > 3)) return tier < 2 ? null : staticFrame(shade);
  const settled = since >= 0;
  const age = since + WIPE_MS;
  const rows: string[] = [];

  if (st.flash && settled && age < WIPE_MS + FLASH_MS) {
    // Tier 2+: one flash frame right after the entrance.
    for (let y = 0; y < FRONT_H; y++) rows.push(FLASH);
  } else if (tier <= 3 || !st.march) {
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
  if (st.sparkles && tier >= 3 && settled && !(st.burst && burstAge < 900)) {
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

  // Burst: sparks shot from the icon across the card, slowing and falling as they go; more on bigger
  // tiers. While they fly the layer sits above the text (its empty pixels are see-through).
  const bursting = st.burst && tier >= 3 && burstAge >= 0 && burstAge < 875;
  if (bursting) {
    const k = Math.floor(burstAge / ANIM_FRAME_MS) + 1;
    const reach = 1 - Math.pow(1 - k / 7, 1.6);
    const count = tier === 3 ? 8 : tier === 4 ? 12 : 16;
    for (let n = 0; n < count; n++) {
      const dx = 18 + hash(n * 7 + 1, 31) * 46;
      const dy = (hash(n * 13 + 5, 97) - 0.5) * 13;
      const x = Math.round(iconX + 8 + dx * reach);
      const y = Math.round(7 + dy * reach + k * k * 0.07);
      if (y < 1 || y > FRONT_H - 2 || x > FRONT_W - 3) continue;
      // They fade: white head with a tail, then the light colour, then the dark one.
      const c = k <= 3 ? "w" : k <= 5 ? "b" : "c";
      rows[y] = put(rows[y], x, c);
      rows[y] = put(rows[y], x - 1, k <= 3 ? "b" : "c");
      if (k <= 3) rows[y] = put(rows[y], x - 2, "c");
    }
  }
  const flashing = st.flash && settled && age < WIPE_MS + FLASH_MS;

  const palette = "! XPM2\n" + FRONT_W + " " + FRONT_H + " 6 1\n. c none\na c " + shade.main + "\nb c " + shade.light + "\nc c " + shade.dark + "\nd c " + scale(shade.main, 0.3) + "\nw c #FFFFFF\n";
  return { id: "f.bg", type: "xpmbitmap", data: palette + rows.join("\n"), x: 0, y: 0, align: "top_left", z_index: bursting && !flashing ? 5 : 0, display: "front" };
}


/** A calm 1 px frame, for styles with no moving effects. */
function staticFrame(shade: Shade): El {
  const edge = repeat("c", FRONT_W);
  const rows: string[] = [edge];
  for (let y = 1; y < FRONT_H - 1; y++) rows.push("c" + INNER + "c");
  rows.push(edge);
  return { id: "f.bg", type: "xpmbitmap", data: "! XPM2\n" + FRONT_W + " " + FRONT_H + " 2 1\n. c none\nc c " + shade.dark + "\n" + rows.join("\n"), x: 0, y: 0, align: "top_left", z_index: 0, display: "front" };
}

// ---- end credits ----

/** Pages slide up into place over this long. */
const CREDITS_SLIDE_MS = 250;
const CREDITS_GOLD = "#FFC83C";

/**
 * The end credits: a title, one page per supporter (their art, name and biggest amount, in their tier's
 * colour), "AND N MORE", then "THANKS FOR WATCHING". Each page slides up as the one before leaves.
 */
function creditsScene(view: FrontView): El[] {
  const roll = view.credits ?? { lines: [], more: 0, total: 0, named: true };
  const pages = creditsPages(roll);
  const at = creditsPageAt(pages, view.cardAgeMs);
  // Ids alternate between two sets so the leaving page and the arriving one never share an element.
  const out = creditsPage(pages[at.index], "f.c" + (at.index % 2) + ".", 0);
  if (at.index > 0 && at.since < CREDITS_SLIDE_MS) {
    const t = at.since / CREDITS_SLIDE_MS;
    const dy = Math.round(FRONT_H * (1 - t));
    for (let i = 0; i < out.length; i++) out[i] = { ...out[i], y: out[i].y + dy };
    for (const el of creditsPage(pages[at.index - 1], "f.c" + ((at.index - 1) % 2) + ".", dy - FRONT_H)) out.push(el);
  }
  // Closing like any card: the style's exit covers draw over the last page.
  if (view.exitAgeMs !== undefined && STYLES[view.style ?? "hype"].exit !== "none") {
    const step = Math.floor(view.exitAgeMs / ANIM_FRAME_MS);
    const h = step === 0 ? 4 : step === 1 ? 7 : FRONT_H;
    out.push(rect("f.cover", 0, 0, FRONT_W, h, { color: "#000000", z: 8 }));
    out.push(rect("f.cover2", 0, FRONT_H - h, FRONT_W, h, { color: "#000000", z: 8 }));
  }
  return out;
}

/** Two centred rows: a small line over a bold one (condensed, then small, if bold is too wide). */
function twoLines(p: string, top: string, bottom: string, topColor: string, bottomColor: string, dy: number): El[] {
  const font: Font = textWidth(bottom, "bold") - 1 <= FRONT_W - 2 ? "bold" : textWidth(bottom, "condensed") - 1 <= FRONT_W - 2 ? "condensed" : "small";
  return [
    text(p + "l1", FRONT_W / 2, NAME_Y + dy, fit(top, FRONT_W - 2, "small"), { font: "small", color: topColor, align: "top_mid", z: 2 }),
    text(p + "l2", FRONT_W / 2, (font === "small" ? SMALL_ON_BIG_Y : BIG_Y) + dy, fit(bottom, FRONT_W - 2, font), { font, color: bottomColor, align: "top_mid", z: 2 }),
  ];
}

function creditsPage(page: CreditsPage, p: string, dy: number): El[] {
  switch (page.kind) {
    case "title":
      return twoLines(p, "TONIGHT'S", "SUPPORTERS", CREDITS_GOLD, NAME_COLOR, dy);
    case "more":
      return twoLines(p, "AND", thousands(page.count) + " MORE", CREDITS_GOLD, NAME_COLOR, dy);
    case "count":
      return twoLines(p, "THANK YOU", thousands(page.count) + (page.count === 1 ? " SUPPORTER" : " SUPPORTERS"), CREDITS_GOLD, NAME_COLOR, dy);
    case "end":
      return twoLines(p, "THANKS FOR", "WATCHING", CREDITS_GOLD, NAME_COLOR, dy);
    case "line": {
      const line = page.line;
      const shade = cardShade(line.kind, line.tier);
      const asCard: FrontCard = { id: "", kind: line.kind, name: line.name, amount: line.amount, tier: line.tier, holdMs: 0, at: 0 };
      const out: El[] = [
        { ...staticFrame(shade), id: p + "bg", y: dy },
        { id: p + "icon", type: "xpmbitmap", data: iconXpm(line.kind, shade), x: 1, y: dy, align: "top_left", z_index: 1, display: "front" },
      ];
      // A page is short, so the name never scrolls: small, else tiny, else cut to fit.
      const name = line.name.toUpperCase();
      const room = TEXT_W - 1;
      const nameFont: Font = textWidth(name, "small") - 1 <= room || textWidth(name, "tiny") - 1 > room ? "small" : "tiny";
      const nameY = nameFont === "small" ? NAME_Y : 1 - CAP.tiny.top;
      out.push(text(p + "l1", TEXT_X, nameY + dy, fit(name, room, nameFont), { font: nameFont, color: NAME_COLOR, z: 2 }));
      const fitted = fitAmount(amountParts(asCard, line.amount), TEXT_W - 1);
      const texts: El[] = [];
      pushAmount(texts, fitted.a, fitted.font, TEXT_X, BIG_Y + dy, SMALL_ON_BIG_Y + dy, shade);
      for (const t of texts) out.push({ ...t, id: p + t.id.slice(2) });
      return out;
    }
  }
}
