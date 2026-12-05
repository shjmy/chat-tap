// The shared contract between the source, the model and the views. Pure types and small constants:
// no device calls, no timers. Every module under src/core and src/views imports from here.

/** Badge bits on a chatter. */
export const BADGE_BROADCASTER = 1;
export const BADGE_MOD = 2;
export const BADGE_VIP = 4;
export const BADGE_SUB = 8;

export interface Who {
  /** Twitch login, lower case, always ASCII. Stable key for a chatter. */
  readonly login: string;
  /** Display name made safe for the bar's fonts: the display-name if it is printable ASCII, else the login. */
  readonly name: string;
  /** Chat colour "#RRGGBB" if the chatter set one, else null. Used only for rain pixels, never for text. */
  readonly color: string | null;
  /** BADGE_* bits. */
  readonly badges: number;
}

/** Sub plan: Prime, or tier 1, 2, 3. */
export type SubPlan = "prime" | "t1" | "t2" | "t3";

interface Base {
  /** Twitch message id (the `id` tag), or a synthetic unique id for demo and inbox events. */
  readonly id: string;
  /** When the source received it, ms since epoch (robotty's `rm-received-ts`, else `tmi-sent-ts`, else now). */
  readonly at: number;
}

/** A chat line. `text` is the raw message (not yet filtered); the views filter and sanitise it. */
export interface ChatMessage extends Base {
  readonly kind: "chat";
  readonly who: Who;
  readonly text: string;
  /** `first-msg=1`: this chatter's first message in the channel. */
  readonly first: boolean;
  /** `msg-id=highlighted-message` (channel points "Highlight my message"). */
  readonly highlighted: boolean;
  /** True when the line came in with `historical=1` before the app's start cursor. Never celebrated. */
  readonly backfill: boolean;
}

/** A Bits cheer (PRIVMSG with a `bits` tag). `text` has the cheermote words. */
export interface Cheer extends Base {
  readonly kind: "cheer";
  readonly who: Who;
  readonly bits: number;
  readonly text: string;
  readonly backfill: boolean;
}

/** A new sub or a resub (USERNOTICE `sub` / `resub`). `months` is cumulative, 1 for a new sub. */
export interface Sub extends Base {
  readonly kind: "sub";
  readonly who: Who;
  readonly plan: SubPlan;
  readonly months: number;
  /** The resub's attached message, "" when none. */
  readonly text: string;
  readonly backfill: boolean;
}

/**
 * Gifted subs. A gift bomb arrives as one `submysterygift` (count = msg-param-mass-gift-count) followed by
 * that many `subgift` lines sharing `msg-param-community-gift-id` (originId). The classifier emits the
 * bomb once with its count and marks the following single gifts with the same originId, so the model
 * can drop them. A lone `subgift` has count 1 and its own originId (or null).
 */
export interface Gift extends Base {
  readonly kind: "gift";
  /** The gifter. Anonymous gifts use login "ananonymousgifter" and name "Anonymous". */
  readonly who: Who;
  readonly count: number;
  readonly plan: SubPlan;
  /** Shared id of a bomb and its per-recipient lines; null for a lone gift without one. */
  readonly originId: string | null;
  /** True for a per-recipient line that belongs to a bomb already announced. */
  readonly partOfBomb: boolean;
  readonly backfill: boolean;
}

/** An incoming raid (USERNOTICE `raid`). */
export interface Raid extends Base {
  readonly kind: "raid";
  readonly who: Who;
  readonly viewers: number;
  readonly backfill: boolean;
}

/** A single message was deleted (CLEARMSG): pull it wherever it is shown. */
export interface Deleted extends Base {
  readonly kind: "deleted";
  readonly targetId: string;
}

/** A user was timed out or banned (CLEARCHAT with a login), or the whole chat was cleared (login null). */
export interface Cleared extends Base {
  readonly kind: "cleared";
  readonly login: string | null;
}

export type ChatEvent = ChatMessage | Cheer | Sub | Gift | Raid | Deleted | Cleared;

/** Events the front celebrates and the back queues as paid. */
export type PaidEvent = Cheer | Sub | Gift | Raid;

// ---- the back screen's "needs you" queue ----

/** Why an item is waiting for the streamer. Lower number = higher in the queue's sort. */
export type NeedReason = "mod" | "paid" | "mention" | "first" | "highlight";

export interface NeedItem {
  /** Same as the event's id. */
  readonly id: string;
  readonly reason: NeedReason;
  readonly event: ChatMessage | PaidEvent;
  /** When it joined the queue (ms). */
  readonly since: number;
}

// ---- the front screen ----

/**
 * What a front card is about. "thanks" is played when the streamer clears a paid item with OK
 * (amount 1 = "TY NAME", more = "TY ALL" with name ""). "focus" is the "+N while you focused" notice
 * (amount = number of events, name ""). "credits" is the end-of-stream roll of supporters (amount = how
 * many; the pages come from the model's `credits`).
 */
export type CardKind = "cheer" | "sub" | "gift" | "raid" | "first" | "thanks" | "mod" | "focus" | "credits";

/** Tier 1 (smallest) to 5 (largest). Bits follow Twitch's gem thresholds 1, 100, 1000, 5000, 10000. */
export type Tier = 1 | 2 | 3 | 4 | 5;

export interface FrontCard {
  /** Unique per card; a gift bomb's card keeps its id while its count rolls up. */
  readonly id: string;
  readonly kind: CardKind;
  /** ASCII name to show, or "" when names on the front are off. Never viewer-typed text. */
  readonly name: string;
  /** Main number: bits, gift count, raid viewers, sub months. 0 when none. */
  readonly amount: number;
  readonly tier: Tier;
  /** How long it stays once shown, ms. 0 = until OK (top tier). */
  readonly holdMs: number;
  /** When it was created (ms). */
  readonly at: number;
}

// ---- settings, as the app reads them ----

export type TextFrom = "everyone" | "subs" | "mods";
export type Source = "twitch" | "inbox" | "demo";

export interface Settings {
  /** Twitch channel login, lower case, "" = none (the app plays the demo). */
  readonly channel: string;
  /** The streamer's own name for mentions, lower case, "" = use the channel. */
  readonly myName: string;
  /** Names on the front, on by default. Off shows icon, tier and amount only. */
  readonly namesOnFront: boolean;
  readonly source: Source;
  /** Smallest cheer that gets a front card. Smaller cheers still go to the back queue. */
  readonly minBits: number;
  /** Whose text the back shows: everyone, subs/VIP/mods only, or mods only. Others show as "(hidden)". */
  readonly textFrom: TextFrom;
  /** Extra blocked words, lower case. */
  readonly blockedWords: readonly string[];
  readonly sound: boolean;
  /** First-time chatters get a small "HI NAME" card on the front. */
  readonly firstOnFront: boolean;
  /**
   * Where the front display points. "camera" (default): it celebrates on stream and never shows viewer
   * text. "me": the bar sits by the monitor, off camera, and the front also shows the queue's text.
   */
  readonly faces: Faces;
  /** Card animations: "hype" (default) or "still" (cards cut in and out, no motion). */
  readonly animations: Animations;
}

export type Animations = "hype" | "still";

export type Faces = "camera" | "me";

export const DEFAULT_SETTINGS: Settings = {
  channel: "",
  myName: "",
  namesOnFront: true,
  source: "twitch",
  minBits: 1,
  textFrom: "everyone",
  blockedWords: [],
  sound: true,
  firstOnFront: true,
  faces: "camera",
  animations: "hype",
};
