// The back display (160x80 grey OLED, facing the streamer; the right 12 px are the firmware's status
// bar, so 148 px are ours). Pure: backScene(view, nowMs) returns the elements for one frame.
//
// Pages: the "needs you" queue (selected item large, the next ones listed below) and the running chat.
// Texts arrive already sanitised and filtered (printable ASCII); the view only wraps and places them.

import { makeXpm } from "./icons.ts";
import type { CardKind, ChatMessage, Cheer, NeedItem, NeedReason, PaidEvent, Sub, Tier } from "../core/types.ts";
import { tierForBits, tierForGift, tierForRaid, tierForSub } from "../core/tiers.ts";
import type { Ticker } from "./front.ts";
import { BACK_USABLE_W as W, LINE, compact, fit, grey, rect, text, textWidth, thousands, wrap, type El, type Font, type Scene } from "./el.ts";

export type ConnState = "live" | "joining" | "offline" | "quiet" | "demo";
export type BackPage = "queue" | "chat";

export interface BackStatus {
  /** Channel login, or "" in demo. */
  readonly channel: string;
  readonly conn: ConnState;
  /** Items in the needs-you queue. */
  readonly waiting: number;
  /** Start = hold: focus mode is on. */
  readonly focus: boolean;
  /** Privacy: all viewer text shows as "(hidden)". */
  readonly privacy: boolean;
}

/** One needs-you item, ready to draw. Build it with queueRow(). */
export interface QueueRow {
  readonly id: string;
  readonly reason: NeedReason;
  /** Short tag: "MOD", "$500", "$SUB", "$x20", "RAID", "@", "NEW", "HL". */
  readonly tag: string;
  readonly name: string;
  /** Sanitised, filtered text ("" when none). */
  readonly text: string;
  /** True when `text` is what a viewer typed (privacy hides it); false for our own descriptions. */
  readonly viewerText: boolean;
  /** Still inside the delete hold-back: the text is not shown yet. */
  readonly held: boolean;
}

/** One running-chat line, ready to draw. Build it with chatRow(). */
export interface ChatRow {
  readonly id: string;
  readonly name: string;
  readonly text: string;
  /** Cheers and subs: drawn inverted. */
  readonly paid: boolean;
  /** "$500" / "$SUB" for paid lines, else "". */
  readonly tag: string;
  /** True when `text` is what a viewer typed (privacy hides it). */
  readonly viewerText: boolean;
  readonly held: boolean;
}

export interface BackView {
  readonly status: BackStatus;
  readonly page: BackPage;
  /** Queue items in queue order. */
  readonly queue: readonly QueueRow[];
  /** Index of the selected queue item. */
  readonly selected: number;
  /** Running chat, oldest first (the model's ring). */
  readonly chat: readonly ChatRow[];
  /** Lines between the bottom of the view and the newest line; 0 = following live. */
  readonly chatOffset: number;
  /** Lines that arrived while scrolled ("PAUSED +N"). */
  readonly newCount: number;
  readonly paused: boolean;
  /** For the empty queue's footer. */
  readonly chatPerMinute: number;
}

const HIDDEN = "(hidden)";
const HELD = "...";

const C_TEXT = grey(255);
const C_BODY = grey(200);
const C_DIM = grey(130);
const C_FAINT = grey(80);
const C_BLACK = "#000000FF";

const STRIP_H = 7;
const BACK = "back" as const;

// ---- adapters from the shared types ----

/** The queue tag for an item: "MOD", "$500", "$SUB", "$x20", "RAID", "@", "NEW", "HL". */
export function reasonTag(item: NeedItem): string {
  switch (item.reason) {
    case "mod":
      return "MOD";
    case "mention":
      return "@";
    case "first":
      return "NEW";
    case "highlight":
      return "HL";
    case "paid":
      return paidTag(item.event);
  }
}

function paidTag(ev: ChatMessage | PaidEvent): string {
  switch (ev.kind) {
    case "cheer":
      return "$" + compact(ev.bits);
    case "sub":
      return ev.months > 1 ? "$SUB " + ev.months + "M" : "$SUB";
    case "gift":
      return "$x" + ev.count;
    case "raid":
      return "RAID";
    default:
      return "$";
  }
}

/** Words for paid events that carry no text of their own (not viewer text, so never hidden). */
function describe(ev: ChatMessage | PaidEvent): string {
  switch (ev.kind) {
    case "cheer":
      return "Cheered " + thousands(ev.bits) + " bits";
    case "sub":
      return ev.months > 1 ? "Resubscribed, " + ev.months + " months" : "Subscribed";
    case "gift":
      return ev.count === 1 ? "Gifted a sub" : "Gifted " + ev.count + " subs";
    case "raid":
      return "Raiding with " + thousands(ev.viewers) + " viewers";
    default:
      return "";
  }
}

/**
 * Build a QueueRow. `clean` turns raw viewer text into what may be shown (sanitise + word filter +
 * the "text from" setting; return "(hidden)" to hide it). `visibleAt` is the model's hold-back time.
 */
export function queueRow(item: NeedItem, clean: (raw: string, ev: ChatMessage | PaidEvent) => string, nowMs: number, visibleAt = 0): QueueRow {
  const ev = item.event;
  const raw = ev.kind === "chat" || ev.kind === "cheer" || ev.kind === "sub" ? ev.text : "";
  const cleaned = raw === "" ? "" : clean(raw, ev);
  const own = cleaned === "" ? describe(ev) : "";
  return {
    id: item.id,
    reason: item.reason,
    tag: reasonTag(item),
    name: ev.who.name,
    text: cleaned !== "" ? cleaned : own,
    viewerText: cleaned !== "",
    held: nowMs < visibleAt,
  };
}

/** Build a ChatRow from a running-chat event. */
export function chatRow(ev: ChatMessage | Cheer | Sub, clean: (raw: string, ev: ChatMessage | Cheer | Sub) => string, nowMs: number, visibleAt = 0): ChatRow {
  const paid = ev.kind !== "chat";
  const cleaned = ev.text === "" ? "" : clean(ev.text, ev);
  return {
    id: ev.id,
    name: ev.who.name,
    text: cleaned !== "" ? cleaned : paid ? describe(ev) : "",
    paid,
    tag: paid ? paidTag(ev) : "",
    viewerText: cleaned !== "",
    held: nowMs < visibleAt,
  };
}

/**
 * The front's version of a queue row when the bar faces the streamer: same text rules as the back
 * (held-back text shows "...", private mode hides viewer text), and a front-sized tag.
 */
export function tickerOf(item: NeedItem, row: QueueRow, others: number, privacy: boolean): Ticker {
  const ev = item.event;
  const icon: CardKind | "logo" =
    item.reason === "paid" && ev.kind !== "chat" ? ev.kind : item.reason === "mod" ? "mod" : item.reason === "first" ? "first" : "logo";
  return {
    icon,
    tier: tickerTier(ev),
    tag: tickerTag(item, row.tag),
    name: row.name,
    text: shown(row, row.viewerText, privacy),
    others,
  };
}

/** The front has 53 px for tag and name, so paid tags drop the "$" (the icon says it) and shrink. */
function tickerTag(item: NeedItem, backTag: string): string {
  const ev = item.event;
  if (item.reason === "mention") return "YOU";
  if (item.reason !== "paid") return backTag;
  switch (ev.kind) {
    case "cheer":
      return compact(ev.bits);
    case "sub":
      return ev.months > 1 ? ev.months + "M" : "NEW";
    case "gift":
      return "x" + ev.count;
    case "raid":
      return compact(ev.viewers);
    default:
      return backTag;
  }
}

function tickerTier(ev: ChatMessage | PaidEvent): Tier {
  switch (ev.kind) {
    case "cheer":
      return tierForBits(ev.bits);
    case "sub":
      return tierForSub(ev.plan);
    case "gift":
      return tierForGift(ev.count);
    case "raid":
      return tierForRaid(ev.viewers);
    default:
      return 1;
  }
}

// ---- scene ----

export function backScene(view: BackView, _nowMs: number): Scene {
  const out: El[] = statusStrip(view);
  if (view.page === "chat") chatPage(view, out);
  else if (view.queue.length === 0) emptyPage(view, out);
  else queuePage(view, out);
  return { elements: out };
}

function t(id: string, x: number, y: number, s: string, font: Font, color: string, align: "top_left" | "top_right" | "top_mid" = "top_left", z = 1): El {
  return text(id, x, y, s, { font, color, align, z, display: BACK });
}

function statusStrip(view: BackView): El[] {
  const s = view.status;
  const out: El[] = [];
  // Right side first (it matters more): the waiting count, then FOCUS / PRIVATE markers.
  let right = W;
  const count = s.waiting > 0 ? s.waiting + " WAITING" : "";
  if (count !== "") {
    out.push(t("b.wait", right, 0, count, "tiny", C_TEXT, "top_right"));
    right -= textWidth(count, "tiny") + 2;
  }
  const marks: Array<[string, string]> = [];
  if (s.privacy) marks.push(["b.priv", "PRIVATE"]);
  if (s.focus) marks.push(["b.focus", "FOCUS"]);
  for (const [id, word] of marks) {
    const w = textWidth(word, "tiny") + 2;
    out.push(rect(id + ".box", right - w, 0, w, 6, { color: C_TEXT, display: BACK, z: 1 }));
    out.push(t(id, right - 1, 0, word, "tiny", C_BLACK, "top_right", 2));
    right -= w + 2;
  }
  // Left side in the room that is left: channel (or DEMO), then the connection state.
  const left = s.conn === "demo" || s.channel === "" ? "DEMO" : s.channel.toUpperCase();
  const state = s.conn === "demo" ? "" : s.conn.toUpperCase();
  const stateW = state === "" ? 0 : textWidth(state, "tiny") + (s.conn === "live" ? 5 : 0) + 3;
  const showState = state !== "" && textWidth(left, "tiny") + stateW <= right - 2;
  const leftRoom = right - 3 - (showState ? stateW : 0);
  const shownLeft = fit(left, leftRoom, "tiny");
  out.push(t("b.ch", 0, 0, shownLeft, "tiny", C_TEXT));
  if (showState) {
    let x = textWidth(shownLeft, "tiny") + 3;
    // LIVE gets a small filled dot in front; the other states are dimmer words.
    if (s.conn === "live") {
      out.push(rect("b.dot", x, 1, 3, 3, { color: C_TEXT, display: BACK }));
      x += 5;
    }
    out.push(t("b.conn", x, 0, state, "tiny", s.conn === "live" ? C_TEXT : C_DIM));
  }
  out.push(rect("b.rule", 0, STRIP_H, W, 1, { color: C_FAINT, display: BACK }));
  return out;
}

function shown(row: { text: string; held: boolean }, viewerText: boolean, privacy: boolean): string {
  if (row.held) return HELD;
  if (privacy && viewerText) return HIDDEN;
  return row.text;
}

function queuePage(view: BackView, out: El[]): void {
  const sel = Math.max(0, Math.min(view.queue.length - 1, view.selected));
  const item = view.queue[sel];
  const top = STRIP_H + 2;

  // Header: inverted tag box, name in bold, position on the right.
  const tagW = textWidth(item.tag, "small") + 3;
  out.push(rect("b.tag.box", 0, top, tagW, 11, { color: C_TEXT, display: BACK }));
  out.push(t("b.tag", 2, top + 1, item.tag, "small", C_BLACK, "top_left", 2));
  const pos = sel + 1 + "/" + view.queue.length;
  const posW = textWidth(pos, "tiny");
  out.push(t("b.pos", W, top + 2, pos, "tiny", C_DIM, "top_right"));
  out.push(t("b.name", tagW + 4, top, fit(item.name, W - tagW - 4 - posW - 4, "bold"), "bold", C_TEXT));

  // Body: up to 4 lines of small text.
  const body = shown(item, item.viewerText, view.status.privacy);
  const lines = wrap(body, W, "small", 4);
  const bodyTop = top + 13;
  for (let i = 0; i < 4; i++) {
    if (i < lines.length) out.push(t("b.q" + i, 0, bodyTop + i * LINE.small, lines[i], "small", C_BODY));
  }

  // The next items, one tiny line each, then a footer: "+N more" and the OK hint.
  const listTop = bodyTop + 4 * LINE.small;
  out.push(rect("b.rule2", 0, listTop, W, 1, { color: C_FAINT, display: BACK }));
  for (let k = 0; k < 2; k++) {
    const next = view.queue[sel + 1 + k];
    if (next === undefined) continue;
    const s = next.tag + " " + next.name + ": " + shown(next, next.viewerText, view.status.privacy);
    out.push(t("b.n" + k, 0, listTop + 2 + k * 7, fit(s, W, "tiny"), "tiny", C_DIM));
  }
  const more = view.queue.length - sel - 3;
  if (more > 0) out.push(t("b.more", 0, 80 - LINE.tiny, "+" + more + " more", "tiny", C_FAINT));
  out.push(t("b.hint", W, 80 - LINE.tiny, "OK = done", "tiny", C_DIM, "top_right"));
}

function emptyPage(view: BackView, out: El[]): void {
  const check = makeXpm(CHECK, { ".": "none", "#": C_TEXT.slice(0, 7) });
  out.push({ id: "b.icon", type: "xpmbitmap", data: check, x: W / 2 - 8, y: 18, align: "top_left", z_index: 1, display: BACK });
  out.push(t("b.title", W / 2, 38, "All caught up", "bold", C_TEXT, "top_mid"));
  const rate = view.chatPerMinute === 0 ? "Chat is quiet" : view.chatPerMinute + " chat msgs / min";
  out.push(t("b.rate", W / 2, 52, rate, "small", C_DIM, "top_mid"));
  out.push(t("b.hint", W / 2, 80 - LINE.tiny, "Turn the wheel for chat", "tiny", C_FAINT, "top_mid"));
}

const CHECK = [
  "................",
  "..............##",
  ".............###",
  "............###.",
  "...........###..",
  "..........###...",
  "##.......###....",
  "###.....###.....",
  ".###...###......",
  "..###.###.......",
  "...#####........",
  "....###.........",
  ".....#..........",
];

/** One visual line of the chat page. */
interface VLine {
  name: string;
  body: string;
  indent: boolean;
  paid: boolean;
  tag: string;
}

const CHAT_LINES = 7;
const INDENT = 8;

function chatPage(view: BackView, out: El[]): void {
  const privacy = view.status.privacy;
  // Walk back from the bottom of the view, filling visual lines from the bottom.
  const bottom = view.chat.length - 1 - Math.max(0, view.chatOffset);
  const lines: VLine[] = [];
  for (let i = bottom; i >= 0 && lines.length < CHAT_LINES; i--) {
    const row = view.chat[i];
    const body = shown(row, row.viewerText, privacy);
    const lead = (row.tag !== "" ? row.tag + " " : "") + row.name + " ";
    const leadW = textWidth(lead, "small");
    const wrapped = wrap(body, W - INDENT, "small", 3, W - leadW);
    const own: VLine[] = [];
    if (wrapped.length === 0) own.push({ name: lead, body: "", indent: false, paid: row.paid, tag: row.tag });
    for (let k = 0; k < wrapped.length; k++) {
      own.push({ name: k === 0 ? lead : "", body: wrapped[k], indent: k > 0, paid: row.paid, tag: row.tag });
    }
    for (let k = own.length - 1; k >= 0 && lines.length < CHAT_LINES; k--) lines.unshift(own[k]);
  }
  const top = STRIP_H + 2;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    const y = top + i * LINE.small;
    if (l.paid) out.push(rect("b.c" + i + ".box", 0, y, W, LINE.small, { color: C_TEXT, display: BACK, z: 1 }));
    const nameColor = l.paid ? C_BLACK : C_TEXT;
    const bodyColor = l.paid ? C_BLACK : C_BODY;
    if (l.name !== "") {
      out.push(t("b.c" + i + "n", 1, y, l.name, "small", nameColor, "top_left", 2));
      out.push(t("b.c" + i, 1 + textWidth(l.name, "small"), y, l.body, "small", bodyColor, "top_left", 2));
    } else {
      out.push(t("b.c" + i, INDENT, y, l.body, "small", bodyColor, "top_left", 2));
    }
  }
  if (lines.length === 0) out.push(t("b.c0", W / 2, 34, "No chat yet", "small", C_DIM, "top_mid"));
  if (view.paused) {
    const label = "PAUSED" + (view.newCount > 0 ? " +" + view.newCount : "");
    const w = textWidth(label, "tiny") + 3;
    out.push(rect("b.pause.box", W - w, 80 - 7, w, 7, { color: C_TEXT, display: BACK, z: 3 }));
    out.push(t("b.pause", W - 1, 80 - 6, label, "tiny", C_BLACK, "top_right", 4));
  }
}

/** Every id the back can draw (chat lines are b.c0..b.c6 with "n" and ".box" variants). */
export const BACK_ID_PREFIX = "b.";
