// Parser for the Streamer.bot / helper inbox: one event per line, the format in docs/inbox-format.md.
//
//   v1|<kind>|<platform>|<id>|<login>|<display>|<amount>|<unit>|<text>
//
// Pure: no device, fetch or timers. Bad lines are skipped, never thrown on.

import type { ChatEvent, SubPlan, Who } from "./types.ts";
import { asciiName } from "./text.ts";

/** Lines read from one file; the rest are dropped. */
export const MAX_LINES_PER_FILE = 50;
/** Longest message text kept, in characters. */
export const MAX_TEXT_LENGTH = 300;
/** Longest display name kept. */
export const MAX_NAME_LENGTH = 25;
/** Longest raw line looked at; longer lines are skipped as malformed. */
export const MAX_LINE_LENGTH = 2000;

export type InboxKind = "chat" | "cheer" | "sub" | "gift" | "raid" | "tip" | "follow" | "superchat" | "member" | "end";
export type InboxPlatform = "twitch" | "youtube" | "kick" | "tiktok" | "other";

/** Every inbox event says where it came from. */
interface FromInbox {
  readonly platform: InboxPlatform;
}

/**
 * A money tip (Streamlabs, StreamElements, Ko-fi) or a YouTube Super Chat. Shaped like a Cheer, with the amount in
 * minor units (cents) and its currency instead of Bits.
 */
export interface InboxTip extends FromInbox {
  readonly kind: "tip";
  readonly id: string;
  readonly at: number;
  readonly who: Who;
  /** Amount in minor units (cents). */
  readonly cents: number;
  /** ISO 4217 code, upper case, "" when the feeder did not say. */
  readonly currency: string;
  /** "superchat" for a YouTube Super Chat, else "tip". */
  readonly via: "tip" | "superchat";
  readonly text: string;
  readonly backfill: boolean;
}

/** A follow. No amount, no text. */
export interface InboxFollow extends FromInbox {
  readonly kind: "follow";
  readonly id: string;
  readonly at: number;
  readonly who: Who;
  readonly backfill: boolean;
}

/** A YouTube (or other) channel membership: like a Sub, with the level's name instead of a Twitch plan. */
export interface InboxMember extends FromInbox {
  readonly kind: "member";
  readonly id: string;
  readonly at: number;
  readonly who: Who;
  readonly months: number;
  /** Membership level name, printable ASCII, "" when none. */
  readonly level: string;
  readonly text: string;
  readonly backfill: boolean;
}

/** The stream ended (Streamer.bot's Stream Offline trigger): the app rolls the end credits. */
export interface InboxEnd extends FromInbox {
  readonly kind: "end";
  readonly id: string;
  readonly at: number;
  readonly backfill: boolean;
}

/** What the parser returns: the shared ChatEvent kinds (tagged with their platform) plus the inbox-only kinds. */
export type InboxEvent =
  | (Extract<ChatEvent, { kind: "chat" | "cheer" | "sub" | "gift" | "raid" }> & FromInbox)
  | InboxTip
  | InboxFollow
  | InboxMember
  | InboxEnd;

export interface InboxParse {
  readonly events: InboxEvent[];
  /** Lines that were not blank or comments but could not be read. */
  readonly skipped: number;
}

/**
 * Parses one inbox file. `now` stamps every event (`at`); `backfill` marks them as history (a file that was already
 * waiting when the app started). Ids that are missing get a synthetic one from `now` and the line number.
 */
export function parseInboxFile(text: string, now: number, backfill = false): InboxParse {
  const events: InboxEvent[] = [];
  let skipped = 0;
  let lineNo = 0;
  // The reader caps the file size (src/app/inbox.ts), so splitting the whole text is cheap.
  for (const rawLine of text.split("\n")) {
    const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;
    if (line.trim() === "" || line.startsWith("#")) continue;
    if (lineNo >= MAX_LINES_PER_FILE) {
      skipped++;
      continue;
    }
    lineNo++;
    const event = parseInboxLine(line, now, lineNo, backfill);
    if (event === null) skipped++;
    else events.push(event);
  }
  return { events, skipped };
}

/** One line, or null when it is not a valid v1 line. */
export function parseInboxLine(line: string, now: number, lineNo = 1, backfill = false): InboxEvent | null {
  if (line.length > MAX_LINE_LENGTH) return null;
  const parts = line.split("|");
  if (parts.length < 9 || parts[0] !== "v1") return null;
  // The text is the last field; a stray unescaped "|" inside it is kept rather than losing the line.
  const [, kindRaw, platformRaw, idRaw, loginRaw, displayRaw, amountRaw, unitRaw] = parts.map(unescapeField);
  const textRaw = unescapeField(parts.slice(8).join("|"));

  const kind = readKind(kindRaw);
  if (kind === null) return null;
  const platform = readPlatform(platformRaw);
  const amount = readAmount(amountRaw);
  if (amount === null) return null;

  const id = cleanId(idRaw) || `inbox-${now}-${lineNo}`;
  const who = makeWho(loginRaw, displayRaw);
  const text = cleanText(textRaw);
  const at = now;

  switch (kind) {
    case "chat":
      return { kind, platform, id, at, who, text, first: false, highlighted: false, backfill };
    case "cheer":
      if (amount < 1) return null;
      return { kind, platform, id, at, who, bits: amount, text, backfill };
    case "sub":
      return { kind, platform, id, at, who, plan: readPlan(unitRaw), months: Math.max(1, amount), text, backfill };
    case "gift":
      return {
        kind,
        platform,
        id,
        at,
        who,
        count: Math.max(1, amount),
        plan: readPlan(unitRaw),
        originId: null,
        partOfBomb: false,
        backfill,
      };
    case "raid":
      return { kind, platform, id, at, who, viewers: amount, backfill };
    case "tip":
    case "superchat":
      if (amount < 1) return null;
      return {
        kind: "tip",
        platform: kind === "superchat" && platformRaw === "" ? "youtube" : platform,
        id,
        at,
        who,
        cents: amount,
        currency: readCurrency(unitRaw),
        via: kind,
        text,
        backfill,
      };
    case "follow":
      return { kind, platform, id, at, who, backfill };
    case "end":
      return { kind, platform, id, at, backfill };
    case "member":
      return {
        kind,
        platform: platformRaw === "" ? "youtube" : platform,
        id,
        at,
        who,
        months: Math.max(1, amount),
        level: cleanText(unitRaw).slice(0, MAX_NAME_LENGTH),
        text,
        backfill,
      };
  }
}

/**
 * The shared ChatEvent for an inbox event whose kind exists in types.ts (chat, cheer, sub, gift, raid), without the
 * platform tag. Null for tips, Super Chats, follows and memberships until types.ts has kinds for them, and for the
 * stream's end (the app handles that itself).
 */
export function toChatEvent(event: InboxEvent): ChatEvent | null {
  switch (event.kind) {
    case "tip":
    case "follow":
    case "member":
    case "end":
      return null;
    default: {
      const { platform: _platform, ...rest } = event;
      return rest as ChatEvent;
    }
  }
}

// ---- field readers ----

/** Undoes the format's escapes: \p = "|", \n = newline, \r = carriage return, \\ = backslash. */
export function unescapeField(field: string): string {
  if (field.indexOf("\\") < 0) return field;
  let out = "";
  for (let i = 0; i < field.length; i++) {
    const c = field[i];
    if (c !== "\\" || i + 1 >= field.length) {
      out += c;
      continue;
    }
    const n = field[++i];
    if (n === "p") out += "|";
    else if (n === "n") out += "\n";
    else if (n === "r") out += "\r";
    else if (n === "\\") out += "\\";
    else out += n; // unknown escape: keep the character
  }
  return out;
}

/** The format's escapes, for feeders written in TypeScript (tests, a future helper). */
export function escapeField(field: string): string {
  return field.replace(/\\/g, "\\\\").replace(/\|/g, "\\p").replace(/\n/g, "\\n").replace(/\r/g, "\\r");
}

const KINDS: readonly InboxKind[] = ["chat", "cheer", "sub", "gift", "raid", "tip", "follow", "superchat", "member", "end"];

function readKind(raw: string): InboxKind | null {
  const k = raw.trim().toLowerCase();
  return (KINDS as readonly string[]).includes(k) ? (k as InboxKind) : null;
}

function readPlatform(raw: string): InboxPlatform {
  switch (raw.trim().toLowerCase()) {
    case "":
    case "tw":
    case "twitch":
      return "twitch";
    case "yt":
    case "youtube":
      return "youtube";
    case "kick":
      return "kick";
    case "tt":
    case "tiktok":
      return "tiktok";
    default:
      return "other";
  }
}

/** A whole number 0 to 10^9; "" is 0; anything else is null (the line is skipped). */
function readAmount(raw: string): number | null {
  const s = raw.trim();
  if (s === "") return 0;
  if (!/^\d{1,10}$/.test(s)) return null;
  const n = Number(s);
  return n <= 1_000_000_000 ? n : null;
}

/** "prime", "t1".."t3", "1".."3", "1000"/"2000"/"3000", "tier 2"; anything else is t1. */
function readPlan(raw: string): SubPlan {
  const s = raw.trim().toLowerCase().replace(/\s+/g, "");
  if (s === "prime") return "prime";
  if (s === "t2" || s === "2" || s === "2000" || s === "tier2") return "t2";
  if (s === "t3" || s === "3" || s === "3000" || s === "tier3") return "t3";
  return "t1";
}

/** Three ASCII letters, upper case, or "". */
function readCurrency(raw: string): string {
  const s = raw.trim().toUpperCase();
  return /^[A-Z]{3}$/.test(s) ? s : "";
}

function cleanId(raw: string): string {
  return raw.trim().replace(/[^A-Za-z0-9_.:-]/g, "").slice(0, 64);
}

/** Login: lower-case [a-z0-9_], at most 25; falls back to the display name's letters, then "viewer". */
function makeWho(loginRaw: string, displayRaw: string): Who {
  let login = asLogin(loginRaw);
  if (login === "") login = asLogin(displayRaw);
  if (login === "") login = "viewer";
  return { login, name: asciiName(displayRaw, login).slice(0, MAX_NAME_LENGTH), color: null, badges: 0 };
}

function asLogin(raw: string): string {
  return raw.trim().toLowerCase().replace(/[^a-z0-9_]/g, "").slice(0, MAX_NAME_LENGTH);
}

/** Message text: control characters become spaces, capped at MAX_TEXT_LENGTH. Not sanitised to ASCII (the views do). */
function cleanText(raw: string): string {
  // eslint-disable-next-line no-control-regex
  const text = raw.replace(/[\u0000-\u001f\u007f]/g, " ").trim();
  return text.length > MAX_TEXT_LENGTH ? text.slice(0, MAX_TEXT_LENGTH) : text;
}

// ---- the inbox folder ----

/** At launch, only the newest this many waiting files are read (as history); older ones are removed unread. */
export const STARTUP_KEEP = 20;

export interface ListedFile {
  readonly name: string;
  readonly size: number;
}

/**
 * Files in the storage API's list reply, oldest first. Feeders name files `<unix-ms>[_<n>].txt`, so sort by the
 * leading number, then by name. Only names of [A-Za-z0-9._-] are taken, so a path built from one stays exact.
 */
export function readFileList(body: string): ListedFile[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return [];
  }
  const list = (parsed as { list?: unknown } | null)?.list;
  if (!Array.isArray(list)) return [];
  const files: ListedFile[] = [];
  for (const item of list) {
    const entry = item as { type?: unknown; name?: unknown; size?: unknown };
    if (entry.type !== "file" || typeof entry.name !== "string") continue;
    if (!/^[A-Za-z0-9._-]{1,64}$/.test(entry.name) || !entry.name.endsWith(".txt")) continue;
    files.push({ name: entry.name, size: typeof entry.size === "number" ? entry.size : 0 });
  }
  files.sort((a, b) => leadingNumber(a.name) - leadingNumber(b.name) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return files;
}

/** The number a file name starts with, or MAX_SAFE_INTEGER when it has none. */
export function leadingNumber(name: string): number {
  const match = /^\d+/.exec(name);
  return match === null ? Number.MAX_SAFE_INTEGER : Number(match[0]);
}

/**
 * What the first listing at launch means for later files, kept as two numbers so a long backlog costs no memory.
 * - backfillUpTo: files numbered up to this were waiting at launch: history, never celebrated (-1: none).
 * - dropBelow: files numbered below this are older than the newest STARTUP_KEEP waiting ones: removed unread.
 */
export interface StartupMarks {
  readonly backfillUpTo: number;
  readonly dropBelow: number;
}

/** `files` sorted oldest first (readFileList). Files without a leading number are always treated as new. */
export function startupMarks(files: readonly ListedFile[]): StartupMarks {
  const numbers: number[] = [];
  for (const f of files) {
    const n = leadingNumber(f.name);
    if (n !== Number.MAX_SAFE_INTEGER) numbers.push(n);
  }
  if (numbers.length === 0) return { backfillUpTo: -1, dropBelow: -1 };
  return {
    backfillUpTo: numbers[numbers.length - 1],
    dropBelow: numbers.length > STARTUP_KEEP ? numbers[numbers.length - STARTUP_KEEP] : -1,
  };
}

export function isBackfillFile(name: string, marks: StartupMarks): boolean {
  const n = leadingNumber(name);
  return n !== Number.MAX_SAFE_INTEGER && n <= marks.backfillUpTo;
}

export function isStaleFile(name: string, marks: StartupMarks): boolean {
  return leadingNumber(name) < marks.dropBelow;
}
