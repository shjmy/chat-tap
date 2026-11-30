// Turn one raw Twitch IRC line into a ChatEvent, or null for lines the app ignores.
// Pure: no device calls. The only state is the small set of open gift-bomb ids in Classifier.
import { parseIrc, type IrcLine } from "./irc.ts";
import { asciiName, sanitize, truncate } from "./text.ts";
import {
  BADGE_BROADCASTER,
  BADGE_MOD,
  BADGE_SUB,
  BADGE_VIP,
  type ChatEvent,
  type ChatMessage,
  type SubPlan,
  type Who,
} from "./types.ts";

export interface ClassifyContext {
  /** The streamer's name for mentions, lower case. */
  readonly myName: string;
  /** Lines received at or before this time (ms) are backfill: history from before the app started. */
  readonly cursor: number;
  /** Time to stamp on a line with no timestamp tags (ms). Defaults to Date.now(). */
  readonly now?: number;
}

/** Login Twitch uses for anonymous gifts. */
export const ANONYMOUS_LOGIN = "ananonymousgifter";

/** The longest mod signal text kept from "!tap ...". */
export const MOD_SIGNAL_MAX = 20;

/** Remembers the last few gift-bomb ids so their per-recipient lines can be marked partOfBomb. */
export class GiftBombs {
  private readonly ids: string[] = [];
  private readonly cap: number;

  constructor(cap = 16) {
    this.cap = cap;
  }

  open(id: string): void {
    if (this.ids.indexOf(id) >= 0) return;
    this.ids.push(id);
    if (this.ids.length > this.cap) this.ids.shift();
  }

  has(id: string): boolean {
    return this.ids.indexOf(id) >= 0;
  }

  clear(): void {
    this.ids.length = 0;
  }
}

/** Stateful wrapper: keep one per source so gift-bomb lines are deduplicated across polls. */
export class Classifier {
  readonly bombs: GiftBombs;

  constructor(maxBombs = 16) {
    this.bombs = new GiftBombs(maxBombs);
  }

  classify(line: string, ctx: ClassifyContext): ChatEvent | null {
    return classify(line, ctx, this.bombs);
  }
}

function toInt(value: string | null): number {
  if (value === null || value === "") return 0;
  const n = parseInt(value, 10);
  return isFinite(n) ? n : 0;
}

function planOf(value: string | null): SubPlan {
  if (value === "Prime") return "prime";
  if (value === "2000") return "t2";
  if (value === "3000") return "t3";
  return "t1";
}

/** BADGE_* bits from the badges tag ("broadcaster/1,subscriber/12") and the mod tag. */
export function badgesOf(badges: string | null, modTag: string | null): number {
  let bits = modTag === "1" ? BADGE_MOD : 0;
  if (!badges) return bits;
  for (const badge of badges.split(",")) {
    const slash = badge.indexOf("/");
    const name = slash < 0 ? badge : badge.slice(0, slash);
    if (name === "broadcaster") bits |= BADGE_BROADCASTER;
    else if (name === "moderator") bits |= BADGE_MOD;
    else if (name === "vip") bits |= BADGE_VIP;
    else if (name === "subscriber" || name === "founder") bits |= BADGE_SUB;
  }
  return bits;
}

function whoOf(irc: IrcLine, login: string, displayName: string | null): Who {
  const color = irc.tag("color");
  return {
    login,
    name: login === ANONYMOUS_LOGIN ? "Anonymous" : asciiName(displayName ?? "", login),
    color: color ? color : null,
    badges: badgesOf(irc.tag("badges"), irc.tag("mod")),
  };
}

/** Strip the CTCP wrapper of "/me" lines: "\x01ACTION waves\x01" -> "waves". */
function actionText(text: string): string {
  if (text.indexOf("\u0001ACTION ") !== 0) return text;
  const end = text.lastIndexOf("\u0001");
  return text.slice(8, end > 7 ? end : text.length);
}

/**
 * Classify one raw IRC line. Pass the same GiftBombs for every line of a source (Classifier does)
 * so the per-recipient lines after a submysterygift come out with partOfBomb = true.
 */
export function classify(line: string, ctx: ClassifyContext, bombs?: GiftBombs): ChatEvent | null {
  const irc = parseIrc(line);
  if (irc === null) return null;
  const command = irc.command;
  if (command !== "PRIVMSG" && command !== "USERNOTICE" && command !== "CLEARMSG" && command !== "CLEARCHAT") {
    return null;
  }

  const at = toInt(irc.tag("rm-received-ts")) || toInt(irc.tag("tmi-sent-ts")) || (ctx.now ?? Date.now());
  const backfill = at <= ctx.cursor;
  const tagId = irc.tag("id");

  if (command === "CLEARMSG") {
    const targetId = irc.tag("target-msg-id");
    if (!targetId) return null;
    return { kind: "deleted", id: tagId || "del-" + targetId, at, targetId };
  }

  if (command === "CLEARCHAT") {
    const login = irc.login === "" ? null : irc.login;
    return { kind: "cleared", id: tagId || "clr-" + (login ?? "*") + "-" + at, at, login };
  }

  const id = tagId || command.toLowerCase() + "-" + at;

  if (command === "PRIVMSG") {
    const login = irc.login || (irc.tag("login") ?? "").toLowerCase();
    if (login === "") return null;
    const who = whoOf(irc, login, irc.tag("display-name"));
    const text = actionText(irc.trailing);
    const bits = toInt(irc.tag("bits"));
    if (bits > 0) return { kind: "cheer", id, at, who, bits, text, backfill };
    return {
      kind: "chat",
      id,
      at,
      who,
      text,
      first: irc.tag("first-msg") === "1",
      highlighted: irc.tag("msg-id") === "highlighted-message",
      backfill,
    };
  }

  // USERNOTICE
  const msgId = irc.tag("msg-id");
  const login = (irc.tag("login") ?? "").toLowerCase();
  const plan = planOf(irc.tag("msg-param-sub-plan"));

  switch (msgId) {
    case "sub":
    case "resub": {
      if (login === "") return null;
      const months = Math.max(1, toInt(irc.tag("msg-param-cumulative-months")));
      const who = whoOf(irc, login, irc.tag("display-name"));
      return { kind: "sub", id, at, who, plan, months, text: irc.trailing, backfill };
    }
    case "subgift":
    case "submysterygift": {
      const gifter = login || ANONYMOUS_LOGIN;
      const who = whoOf(irc, gifter, irc.tag("display-name"));
      const communityId = irc.tag("msg-param-community-gift-id");
      if (msgId === "submysterygift") {
        const originId = communityId || irc.tag("msg-param-origin-id") || null;
        if (originId !== null && bombs) bombs.open(originId);
        const count = Math.max(1, toInt(irc.tag("msg-param-mass-gift-count")));
        return { kind: "gift", id, at, who, count, plan, originId, partOfBomb: false, backfill };
      }
      // A single gift: part of a bomb when it shares an id with a submysterygift we have seen.
      const partOfBomb = !!communityId && !!bombs && bombs.has(communityId);
      const originId = communityId || irc.tag("msg-param-origin-id") || null;
      return { kind: "gift", id, at, who, count: 1, plan, originId, partOfBomb, backfill };
    }
    case "raid": {
      const raider = (irc.tag("msg-param-login") || login).toLowerCase();
      if (raider === "") return null;
      const who = whoOf(irc, raider, irc.tag("msg-param-displayName") || irc.tag("display-name"));
      const viewers = toInt(irc.tag("msg-param-viewerCount"));
      return { kind: "raid", id, at, who, viewers, backfill };
    }
    default:
      return null;
  }
}

/** True when the text mentions `myName` as a whole word, with or without "@". Case-insensitive. */
export function isMention(text: string, myName: string): boolean {
  if (myName === "") return false;
  const lower = text.toLowerCase();
  const name = myName.toLowerCase();
  let from = 0;
  for (;;) {
    const at = lower.indexOf(name, from);
    if (at < 0) return false;
    const end = at + name.length;
    if (!isNameChar(lower.charCodeAt(at - 1)) && !isNameChar(lower.charCodeAt(end))) return true;
    from = at + 1;
  }
}

/** Letters, digits and "_" (Twitch login characters). NaN (out of range) is not one. */
function isNameChar(c: number): boolean {
  return (c >= 97 && c <= 122) || (c >= 48 && c <= 57) || c === 95;
}

/**
 * A mod signal: a chat message from a moderator or the broadcaster that starts with "!tap ".
 * Returns the rest, sanitised and cut to MOD_SIGNAL_MAX characters, or null.
 */
export function modSignal(msg: ChatMessage): string | null {
  if ((msg.who.badges & (BADGE_MOD | BADGE_BROADCASTER)) === 0) return null;
  const text = msg.text.trimStart();
  if (text.slice(0, 5).toLowerCase() !== "!tap ") return null;
  const rest = sanitize(text.slice(5));
  return rest === "" ? null : truncate(rest, MOD_SIGNAL_MAX);
}
