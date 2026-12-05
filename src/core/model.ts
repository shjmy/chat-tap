// The app's brain between classified events and the two screens. Pure: no device calls, no timers.
// Every method that depends on time takes `now` (ms since epoch) so tests are deterministic.
//
// What it keeps:
// - the running chat ring (back screen, second page), with a scroll offset that pauses while scrolled;
// - the "needs you" queue (back screen, first page), mod signals on top, then oldest first;
// - the front card queue: one card on screen, the highest tier jumps the line, otherwise FIFO;
// - hold-back for deletes: text is revealed only once it is HOLD_BACK_MS old;
// - focus (Start) and privacy (long Start) flags, sound cues, chat rate and the idle "rain" feed.
//
// Tier and hold-time tables (tiers.ts) and the mod-signal check (classify.ts) are injected through options,
// so tests can use simple tables.

import type {
  CardKind,
  ChatEvent,
  ChatMessage,
  Cheer,
  Cleared,
  Deleted,
  FrontCard,
  Gift,
  NeedItem,
  NeedReason,
  PaidEvent,
  Settings,
  Sub,
  Tier,
  Who,
} from "./types.ts";
import { DEFAULT_SETTINGS } from "./types.ts";
import { MAX_HOLD_MS } from "./tiers.ts";
import { creditsDuration, Supporters, type CreditsRoll } from "./credits.ts";

// ---- tunables ----

/** Chat text (and paid text) stays hidden this long after it arrives, so a quick delete never shows. */
export const HOLD_BACK_MS = 2000;
/** Lines kept in the running chat ring. */
export const CHAT_RING_SIZE = 40;
/** Scrolling back stops when this many lines still fill the chat page. */
export const CHAT_PAGE_LINES = 6;
/** Items kept in the needs-you queue. Overflow drops the oldest non-paid item first. */
export const QUEUE_CAP = 30;
/** Front cards waiting behind the current one. Overflow drops the least important and is counted. */
export const PENDING_CAP = 20;
/** How long the "TY NAME" card stays. */
export const THANKS_HOLD_MS = 3000;
/** How long the "+N while you focused" card stays. */
export const FOCUS_SUMMARY_HOLD_MS = 4000;
/** Further gifts by the same gifter within this window roll into the same card. */
export const GIFT_GROUP_WINDOW_MS = 10000;
/** Rain drops kept between drains. */
export const RAIN_CAP = 32;
/** Sound cues kept between drains. */
export const SOUND_CAP = 8;

const DELETED_MEMORY = 64;
const CLEARED_MEMORY = 32;
const GIFT_GROUP_MEMORY = 8;
const RATE_WINDOW_S = 60;

/** A needs-you item with the time its text may be shown (hold-back for deletes). */
export interface QueuedItem extends NeedItem {
  readonly visibleAt: number;
}

/** One line of the running chat. */
export interface ChatLine {
  readonly id: string;
  readonly event: ChatMessage | Cheer | Sub;
  /** When the text may be shown (hold-back). Backfill lines are visible at once. */
  readonly visibleAt: number;
}

export interface ChatView {
  /** Oldest first, newest last. At most CHAT_RING_SIZE. */
  readonly lines: readonly ChatLine[];
  /** Lines between the bottom of the view and the newest line. 0 = following live chat. */
  readonly offset: number;
  /** Lines that arrived while scrolled and are below the view (the "+N new" badge). */
  readonly newCount: number;
  /** True while scrolled away from the newest line. */
  readonly paused: boolean;
}

export type SoundKind = CardKind;

export interface SoundCue {
  readonly kind: SoundKind;
  readonly tier: Tier;
}

export interface RainDrop {
  /** The chatter's colour, or null for the default calm colour. Never used for text. */
  readonly color: string | null;
  /** A bigger drop for a mention or a first-time chatter. */
  readonly big: boolean;
}

export interface Status {
  /** Live chat lines (chat, cheer, sub) in the last 60 s. */
  readonly chatPerMinute: number;
  /** Items in the needs-you queue. */
  readonly waiting: number;
  /** Arrival time of the last live paid event, or null. */
  readonly lastPaidAt: number | null;
}

export type Page = "queue" | "chat";

export interface ModelOptions {
  readonly settings?: Settings;
  /** Tier of a paid event (tiers.ts). For a rolled-up gift bomb it gets a gift with the total count. */
  readonly tierOf: (ev: PaidEvent) => Tier;
  /** Hold time for an event card of this tier, ms; 0 = until OK (tiers.ts). */
  readonly holdMs: (tier: Tier, kind: CardKind) => number;
  /** Does this chat text mention the streamer? (classify.ts) */
  readonly isMention?: (text: string) => boolean;
  /** Is this a mod signal ("!tap ..." from a mod or the broadcaster)? (classify.ts) */
  readonly modSignal: (msg: ChatMessage) => boolean;
  /** Safe name for the front, e.g. "A SUPPORTER" for a blocked name (filter.ts). */
  readonly nameFor?: (who: Who) => string;
}

// ---- internals ----

interface CardEntry {
  card: FrontCard;
  /** Whose event made it, for clears. null for thanks-all and focus notices. */
  login: string | null;
  /** Event ids behind it, so OK on that event can dismiss an until-OK card. */
  sourceIds: string[];
  /** Arrival order, for FIFO within a priority. */
  seq: number;
}

interface Current {
  entry: CardEntry;
  shownAt: number;
  endsAt: number;
}

interface GiftGroup {
  gifter: string;
  originIds: string[];
  first: Gift;
  total: number;
  lastAt: number;
  cardId: string;
  /** Queue item holding the running total, or null once it was handled. */
  queueId: string | null;
}

function isPaid(ev: ChatEvent): ev is PaidEvent {
  return ev.kind === "cheer" || ev.kind === "sub" || ev.kind === "gift" || ev.kind === "raid";
}

function cardAmount(ev: PaidEvent): number {
  switch (ev.kind) {
    case "cheer":
      return ev.bits;
    case "sub":
      return ev.months;
    case "gift":
      return ev.count;
    case "raid":
      return ev.viewers;
  }
}

/** Order of the front queue: thanks and notices (the streamer just acted), then top-tier cards, then by tier. */
function cardRank(card: FrontCard): number {
  if (card.kind === "thanks" || card.kind === "focus") return 200;
  // The credits wait until every other card has played.
  if (card.kind === "credits") return 0;
  return card.tier === 5 ? 100 : card.tier * 10;
}

function effectiveHold(card: FrontCard): number {
  if (card.kind === "credits") return card.holdMs; // the roll runs to its end
  return card.holdMs <= 0 ? MAX_HOLD_MS : Math.min(card.holdMs, MAX_HOLD_MS);
}

export class ChatModel {
  private settings: Settings;
  private readonly tierOf: (ev: PaidEvent) => Tier;
  private readonly holdFor: (tier: Tier, kind: CardKind) => number;
  private readonly isMention: (text: string) => boolean;
  private readonly modSignal: (msg: ChatMessage) => boolean;
  private readonly nameFor: (who: Who) => string;

  private ring: ChatLine[] = [];
  private chatOffset = 0;
  private chatNew = 0;

  private needs: QueuedItem[] = [];

  private current: Current | null = null;
  private pending: CardEntry[] = [];
  private overflow = 0;
  private seq = 0;
  private giftGroups: GiftGroup[] = [];

  private deletedIds: string[] = [];
  private clearedLogins = new Map<string, number>();
  private clearedAllAt = -Infinity;

  private focusOn = false;
  private focusCount = 0;
  private privacyOn = false;

  private currentPage: Page = "queue";
  private selectedIndex = 0;

  private sounds: SoundCue[] = [];
  private rain: RainDrop[] = [];
  private rateSec: number[] = new Array<number>(RATE_WINDOW_S).fill(-1);
  private rateCount: number[] = new Array<number>(RATE_WINDOW_S).fill(0);
  private lastPaid: number | null = null;
  private supporters = new Supporters();
  private roll: CreditsRoll | null = null;
  private lastTickAt = -Infinity;

  constructor(options: ModelOptions) {
    this.settings = options.settings ?? DEFAULT_SETTINGS;
    this.tierOf = options.tierOf;
    this.holdFor = options.holdMs;
    this.isMention = options.isMention ?? (() => false);
    this.modSignal = options.modSignal;
    this.nameFor = options.nameFor ?? ((who) => who.name);
  }

  // ---- getters for the views ----

  /** The card on the front now, or null (idle, or focused). */
  get currentCard(): FrontCard | null {
    return this.current ? this.current.entry.card : null;
  }

  /** When the current card was first shown (for the odometer and blink), or null. */
  get currentShownAt(): number | null {
    return this.current ? this.current.shownAt : null;
  }

  /** When the current card leaves on its own, or null. */
  get currentEndsAt(): number | null {
    return this.current ? this.current.endsAt : null;
  }

  /** The pages of the latest end-credits roll (for a "credits" card), or null. */
  get credits(): CreditsRoll | null {
    return this.roll;
  }

  /** How many people supported since the start (or the last reset). */
  get supporterCount(): number {
    return this.supporters.size;
  }

  /** Cards waiting behind the current one, including ones merged away by the cap (the "+N" badge). */
  get pendingCount(): number {
    return this.pending.length + this.overflow;
  }

  /** The needs-you queue in display order: mod signals first, then oldest first. */
  get queue(): readonly QueuedItem[] {
    return this.needs;
  }

  get chat(): ChatView {
    return {
      lines: this.ring,
      offset: this.chatOffset,
      newCount: this.chatNew,
      paused: this.chatOffset > 0,
    };
  }

  get focused(): boolean {
    return this.focusOn;
  }

  /** How many queue-worthy events arrived during the current focus. */
  get focusedCount(): number {
    return this.focusCount;
  }

  /** Privacy (long Start): the views hide all viewer text on both screens. */
  get privacy(): boolean {
    return this.privacyOn;
  }

  get page(): Page {
    return this.currentPage;
  }

  /** Selected queue index (meaningful on the "queue" page). */
  get selected(): number {
    return this.selectedIndex;
  }

  /** Is this item's text past its hold-back? Unknown ids are not revealed. */
  isRevealed(id: string, now: number): boolean {
    const item = this.needs.find((n) => n.id === id) ?? this.ring.find((l) => l.id === id);
    return item !== undefined && now >= item.visibleAt;
  }

  status(now: number): Status {
    const sec = Math.floor(now / 1000);
    let count = 0;
    for (let i = 0; i < RATE_WINDOW_S; i++) {
      const s = this.rateSec[i];
      if (s > sec - RATE_WINDOW_S && s <= sec) count += this.rateCount[i];
    }
    return { chatPerMinute: count, waiting: this.needs.length, lastPaidAt: this.lastPaid };
  }

  /** New rain drops since the last drain (oldest first). */
  drainRain(): RainDrop[] {
    const out = this.rain;
    this.rain = [];
    return out;
  }

  /** Sound cues since the last drain. Always empty while focused or with sound off. */
  drainSounds(): SoundCue[] {
    const out = this.sounds;
    this.sounds = [];
    return out;
  }

  // ---- input ----

  ingest(ev: ChatEvent, now: number): void {
    if (ev.kind === "deleted") {
      this.applyDelete(ev);
      return;
    }
    if (ev.kind === "cleared") {
      this.applyClear(ev);
      return;
    }
    if (this.isRetracted(ev)) return;

    if (ev.kind === "chat" || ev.kind === "cheer" || ev.kind === "sub") this.addChatLine(ev, now);

    if (ev.backfill) return; // D4: history is never celebrated nor queued.

    if (isPaid(ev)) {
      this.lastPaid = now;
      // A gift bomb's per-recipient lines are counted with the bomb.
      if (!(ev.kind === "gift" && ev.partOfBomb)) this.supporters.add(ev, this.nameFor(ev.who));
    }

    switch (ev.kind) {
      case "chat":
        this.routeChat(ev, now);
        break;
      case "cheer":
        this.addNeed(ev, "paid", now);
        if (ev.bits >= this.settings.minBits) this.addEventCard(ev, now);
        break;
      case "sub":
      case "raid":
        this.addNeed(ev, "paid", now);
        this.addEventCard(ev, now);
        break;
      case "gift":
        this.routeGift(ev, now);
        break;
    }
  }

  /**
   * Advance the front: end the current card when its hold is over, show the next one.
   * Returns true when anything visible changed (a card, or text passing its hold-back).
   */
  tick(now: number): boolean {
    let changed = false;
    if (this.current && now >= this.current.endsAt) {
      this.current = null;
      changed = true;
    }
    if (!this.current && !this.focusOn && this.showNext(now)) changed = true;
    if (this.revealedBetween(this.lastTickAt, now)) changed = true;
    if (now > this.lastTickAt) this.lastTickAt = now;
    return changed;
  }

  // ---- controls ----

  /**
   * OK: handle the selected queue item (the top one unless the wheel moved the selection).
   * A paid item queues a "TY NAME" card. An until-OK card on the front is dismissed when OK handles its
   * own event, or when the queue is empty. Returns true when something changed.
   */
  handleTop(now: number): boolean {
    // OK during the credits stops them.
    if (this.current && this.current.entry.card.kind === "credits") {
      this.current = null;
      return true;
    }
    const index = this.currentPage === "queue" ? this.selectedIndex : 0;
    const item = this.needs[index];
    let changed = false;

    const cur = this.current;
    if (cur && cur.entry.card.holdMs === 0 && (!item || cur.entry.sourceIds.includes(item.id))) {
      this.current = null;
      changed = true;
    }
    if (!item) return changed;

    this.removeNeedAt(index);
    if (item.reason === "paid") {
      const ev = item.event as PaidEvent;
      this.forgetGiftQueue(item.id);
      this.pushThanks(
        `ty:${item.id}`,
        this.settings.namesOnFront ? this.nameFor(ev.who) : "",
        1,
        this.tierOf(ev),
        ev.who.login,
        now,
      );
    }
    return true;
  }

  /**
   * Long OK: remove every paid item. One supporter gets "TY NAME"; several get one "TY ALL" card
   * (name "", amount = how many, the highest tier). Returns how many were cleared.
   */
  clearPaid(now: number): number {
    const paid = this.needs.filter((n) => n.reason === "paid");
    if (paid.length === 0) return 0;
    const ids = new Set(paid.map((n) => n.id));
    this.needs = this.needs.filter((n) => n.reason !== "paid");
    this.clampSelection();
    for (const id of ids) this.forgetGiftQueue(id);

    const cur = this.current;
    if (cur && cur.entry.card.holdMs === 0 && cur.entry.sourceIds.some((id) => ids.has(id))) {
      this.current = null;
    }

    let tier: Tier = 1;
    for (const item of paid) {
      const t = this.tierOf(item.event as PaidEvent);
      if (t > tier) tier = t;
    }
    if (paid.length === 1) {
      const ev = paid[0].event as PaidEvent;
      const name = this.settings.namesOnFront ? this.nameFor(ev.who) : "";
      this.pushThanks(`ty:${paid[0].id}`, name, 1, tier, ev.who.login, now);
    } else {
      this.pushThanks(`ty-all:${now}`, "", paid.length, tier, null, now);
    }
    return paid.length;
  }

  /**
   * End credits: the stream's supporters roll across the front, biggest first, then "THANKS FOR WATCHING".
   * They wait until the cards ahead of them have played. Not while focused. Returns true when queued.
   */
  rollCredits(now: number): boolean {
    if (this.focusOn) return false;
    if (this.current?.entry.card.kind === "credits" || this.pending.some((e) => e.card.kind === "credits")) return false;
    this.pushCard({ card: this.creditsCard(`credits:${now}`, now), login: null, sourceIds: [], seq: this.seq++ });
    return true;
  }

  /** A credits card for the supporters as they are now (and the roll the front reads). */
  private creditsCard(id: string, now: number): FrontCard {
    const roll = this.supporters.roll(this.settings.namesOnFront);
    this.roll = roll;
    let tier: Tier = 1;
    for (const line of roll.lines) if (line.tier > tier) tier = line.tier;
    return { id, kind: "credits", name: "", amount: roll.total, tier, holdMs: creditsDuration(roll), at: now };
  }

  /** Forget the supporters (the demo starts a new show each pass). */
  resetSupporters(): void {
    this.supporters.clear();
  }

  /**
   * Start: focus (hold) on or off. On: the front goes idle at once, cards and sounds stop, events keep
   * queuing on the back and are counted. Off: a "+N while you focused" card if anything arrived.
   */
  setFocus(on: boolean, now: number): void {
    if (on === this.focusOn) return;
    this.focusOn = on;
    if (on) {
      this.current = null;
      this.pending = [];
      this.overflow = 0;
      this.sounds = [];
      this.focusCount = 0;
      return;
    }
    if (this.focusCount > 0) {
      const card: FrontCard = {
        id: `focus:${now}`,
        kind: "focus",
        name: "",
        amount: this.focusCount,
        tier: 1,
        holdMs: FOCUS_SUMMARY_HOLD_MS,
        at: now,
      };
      this.pushCard({ card, login: null, sourceIds: [], seq: this.seq++ });
    }
    this.focusCount = 0;
  }

  /** Long Start: hide all viewer text on both screens. */
  setPrivate(on: boolean): void {
    this.privacyOn = on;
  }

  /**
   * Wheel. One straight track: queue item 0 .. n-1, then the chat page at the newest line, then older
   * chat lines. Positive delta moves forward (down the queue, then back in chat history).
   */
  scroll(delta: number): void {
    const steps = Math.abs(Math.trunc(delta));
    const dir = delta > 0 ? 1 : -1;
    for (let i = 0; i < steps; i++) {
      if (dir > 0) this.stepForward();
      else this.stepBack();
    }
  }

  // ---- routing ----

  private routeChat(msg: ChatMessage, now: number): void {
    const mention = this.isMention(msg.text);
    this.pushRain(msg.who.color, mention || msg.first);

    if (this.modSignal(msg)) {
      this.addNeed(msg, "mod", now);
      this.cue("mod", 1);
    } else if (mention) {
      this.addNeed(msg, "mention", now);
    } else if (msg.first) {
      this.addNeed(msg, "first", now);
    } else if (msg.highlighted) {
      this.addNeed(msg, "highlight", now);
    }

    if (msg.first && this.settings.firstOnFront && !this.focusOn) {
      const card: FrontCard = {
        id: msg.id,
        kind: "first",
        name: this.settings.namesOnFront ? this.nameFor(msg.who) : "",
        amount: 0,
        tier: 1,
        holdMs: this.holdFor(1, "first"),
        at: now,
      };
      this.pushCard({ card, login: msg.who.login, sourceIds: [msg.id], seq: this.seq++ });
    }
  }

  private routeGift(gift: Gift, now: number): void {
    // The bomb was announced once; its per-recipient lines are noise.
    if (gift.partOfBomb) return;

    this.giftGroups = this.giftGroups.filter((g) => now - g.lastAt <= GIFT_GROUP_WINDOW_MS);
    const group = this.giftGroups.find(
      (g) =>
        (gift.originId !== null && g.originIds.includes(gift.originId)) ||
        (g.gifter === gift.who.login && now - g.lastAt <= GIFT_GROUP_WINDOW_MS),
    );

    if (!group) {
      this.addNeed(gift, "paid", now);
      this.addEventCard(gift, now);
      this.giftGroups.push({
        gifter: gift.who.login,
        originIds: gift.originId !== null ? [gift.originId] : [],
        first: gift,
        total: gift.count,
        lastAt: now,
        cardId: gift.id,
        queueId: gift.id,
      });
      if (this.giftGroups.length > GIFT_GROUP_MEMORY) this.giftGroups.shift();
      return;
    }

    // Roll up into the existing group.
    group.total += gift.count;
    group.lastAt = now;
    if (gift.originId !== null && !group.originIds.includes(gift.originId)) group.originIds.push(gift.originId);
    const rolled: Gift = { ...group.first, count: group.total };

    // Back: extend the queued item, or start a new one if it was already handled.
    const qi = group.queueId === null ? -1 : this.needs.findIndex((n) => n.id === group.queueId);
    if (qi >= 0) {
      this.needs[qi] = { ...this.needs[qi], event: rolled };
    } else {
      this.addNeed(gift, "paid", now);
      group.queueId = gift.id;
    }

    if (this.focusOn) return;

    // Front: extend the card on screen (restarting its hold), or the waiting one, or re-open it.
    const tier = this.tierOf(rolled);
    const holdMs = this.holdFor(tier, "gift");
    const update = (entry: CardEntry): void => {
      entry.card = { ...entry.card, amount: group.total, tier, holdMs };
      entry.sourceIds.push(gift.id);
    };
    if (this.current && this.current.entry.card.id === group.cardId) {
      update(this.current.entry);
      this.current.endsAt = now + effectiveHold(this.current.entry.card);
      return;
    }
    const waiting = this.pending.find((e) => e.card.id === group.cardId);
    if (waiting) {
      update(waiting);
      return;
    }
    const card: FrontCard = {
      id: group.cardId,
      kind: "gift",
      name: this.settings.namesOnFront ? this.nameFor(gift.who) : "",
      amount: group.total,
      tier,
      holdMs,
      at: now,
    };
    this.pushCard({ card, login: gift.who.login, sourceIds: [group.first.id, gift.id], seq: this.seq++ });
  }

  private addEventCard(ev: PaidEvent, now: number): void {
    if (this.focusOn) return;
    const tier = this.tierOf(ev);
    const card: FrontCard = {
      id: ev.id,
      kind: ev.kind,
      name: this.settings.namesOnFront ? this.nameFor(ev.who) : "",
      amount: cardAmount(ev),
      tier,
      holdMs: this.holdFor(tier, ev.kind),
      at: now,
    };
    this.pushCard({ card, login: ev.who.login, sourceIds: [ev.id], seq: this.seq++ });
  }

  private pushThanks(id: string, name: string, amount: number, tier: Tier, login: string | null, now: number): void {
    if (this.focusOn) return;
    const card: FrontCard = { id, kind: "thanks", name, amount, tier, holdMs: THANKS_HOLD_MS, at: now };
    this.pushCard({ card, login, sourceIds: [], seq: this.seq++ });
  }

  private pushCard(entry: CardEntry): void {
    this.pending.push(entry);
    if (this.pending.length > PENDING_CAP) {
      // Drop the card that would be shown last, and count it in the badge.
      let worst = 0;
      for (let i = 1; i < this.pending.length; i++) {
        const a = this.pending[i];
        const b = this.pending[worst];
        const ra = cardRank(a.card);
        const rb = cardRank(b.card);
        if (ra < rb || (ra === rb && a.seq > b.seq)) worst = i;
      }
      this.pending.splice(worst, 1);
      this.overflow++;
    }
  }

  private showNext(now: number): boolean {
    if (this.pending.length === 0) {
      this.overflow = 0;
      return false;
    }
    let best = 0;
    for (let i = 1; i < this.pending.length; i++) {
      const a = this.pending[i];
      const b = this.pending[best];
      const ra = cardRank(a.card);
      const rb = cardRank(b.card);
      if (ra > rb || (ra === rb && a.seq < b.seq)) best = i;
    }
    const entry = this.pending.splice(best, 1)[0];
    if (this.pending.length === 0) this.overflow = 0;
    // The credits read the supporters when they start, so anyone who came in while they waited is in them.
    if (entry.card.kind === "credits") entry.card = this.creditsCard(entry.card.id, now);
    this.current = { entry, shownAt: now, endsAt: now + effectiveHold(entry.card) };
    this.cue(entry.card.kind, entry.card.tier);
    return true;
  }

  // ---- the needs-you queue ----

  private addNeed(ev: ChatMessage | PaidEvent, reason: NeedReason, now: number): void {
    const item: QueuedItem = { id: ev.id, reason, event: ev, since: now, visibleAt: now + HOLD_BACK_MS };
    if (this.focusOn) this.focusCount++;

    // Mod signals sit on top (after earlier mod signals); everything else is oldest first.
    let index = this.needs.length;
    if (reason === "mod") {
      index = 0;
      while (index < this.needs.length && this.needs[index].reason === "mod") index++;
    }
    this.needs.splice(index, 0, item);
    if (this.currentPage === "queue" && index <= this.selectedIndex && this.selectedIndex > 0) {
      this.selectedIndex++;
    }

    if (this.needs.length > QUEUE_CAP) {
      let drop = this.needs.findIndex((n) => n.reason !== "paid" && n.reason !== "mod");
      if (drop < 0) drop = this.needs.findIndex((n) => n.reason !== "paid");
      if (drop < 0) drop = this.oldestIndex();
      this.removeNeedAt(drop);
    }
  }

  private oldestIndex(): number {
    let oldest = 0;
    for (let i = 1; i < this.needs.length; i++) if (this.needs[i].since < this.needs[oldest].since) oldest = i;
    return oldest;
  }

  private removeNeedAt(index: number): void {
    this.needs.splice(index, 1);
    if (index < this.selectedIndex) this.selectedIndex--;
    this.clampSelection();
  }

  private removeNeedsWhere(pred: (item: QueuedItem) => boolean): void {
    for (let i = this.needs.length - 1; i >= 0; i--) if (pred(this.needs[i])) this.removeNeedAt(i);
  }

  private clampSelection(): void {
    const max = Math.max(0, this.needs.length - 1);
    if (this.selectedIndex > max) this.selectedIndex = max;
    if (this.selectedIndex < 0) this.selectedIndex = 0;
  }

  private forgetGiftQueue(queueId: string): void {
    for (const g of this.giftGroups) if (g.queueId === queueId) g.queueId = null;
  }

  // ---- the running chat ----

  private addChatLine(ev: ChatMessage | Cheer | Sub, now: number): void {
    const visibleAt = ev.backfill ? now : now + HOLD_BACK_MS;
    this.ring.push({ id: ev.id, event: ev, visibleAt });
    if (this.ring.length > CHAT_RING_SIZE) this.ring.shift();
    if (this.chatOffset > 0) {
      // Paused: keep the view still and count what is below it.
      this.chatOffset++;
      this.chatNew++;
    }
    this.clampChatOffset();
    if (!ev.backfill) this.countRate(now);
    if (!ev.backfill && ev.kind !== "chat") this.pushRain(ev.who.color, false);
  }

  private removeChatLinesWhere(pred: (line: ChatLine) => boolean): void {
    for (let i = this.ring.length - 1; i >= 0; i--) {
      if (!pred(this.ring[i])) continue;
      const bottom = this.ring.length - 1 - this.chatOffset;
      this.ring.splice(i, 1);
      if (i > bottom && this.chatOffset > 0) this.chatOffset--;
    }
    this.clampChatOffset();
  }

  private clampChatOffset(): void {
    const max = Math.max(0, this.ring.length - CHAT_PAGE_LINES);
    if (this.chatOffset > max) this.chatOffset = max;
    if (this.chatNew > this.chatOffset) this.chatNew = this.chatOffset;
  }

  private stepForward(): void {
    if (this.currentPage === "queue") {
      if (this.selectedIndex < this.needs.length - 1) {
        this.selectedIndex++;
      } else {
        this.currentPage = "chat";
        this.chatOffset = 0;
        this.chatNew = 0;
      }
      return;
    }
    if (this.chatOffset < this.ring.length - CHAT_PAGE_LINES) this.chatOffset++;
  }

  private stepBack(): void {
    if (this.currentPage === "chat") {
      if (this.chatOffset > 0) {
        this.chatOffset--;
        if (this.chatNew > this.chatOffset) this.chatNew = this.chatOffset;
      } else {
        this.currentPage = "queue";
        this.selectedIndex = Math.max(0, this.needs.length - 1);
      }
      return;
    }
    if (this.selectedIndex > 0) this.selectedIndex--;
  }

  // ---- deletes and clears ----

  private applyDelete(ev: Deleted): void {
    this.deletedIds.push(ev.targetId);
    if (this.deletedIds.length > DELETED_MEMORY) this.deletedIds.shift();
    this.removeChatLinesWhere((l) => l.id === ev.targetId);
    this.removeNeedsWhere((n) => n.id === ev.targetId);
    this.forgetGiftQueue(ev.targetId);
  }

  private applyClear(ev: Cleared): void {
    if (ev.login === null) {
      // /clear: wipe chat text everywhere. Paid items stay queued (they still deserve a thanks).
      this.clearedAllAt = Math.max(this.clearedAllAt, ev.at);
      this.removeChatLinesWhere(() => true);
      this.chatOffset = 0;
      this.chatNew = 0;
      this.removeNeedsWhere((n) => n.event.kind === "chat");
      return;
    }

    const login = ev.login;
    this.clearedLogins.delete(login);
    this.clearedLogins.set(login, ev.at);
    if (this.clearedLogins.size > CLEARED_MEMORY) {
      const oldest = this.clearedLogins.keys().next().value;
      if (oldest !== undefined) this.clearedLogins.delete(oldest);
    }

    this.removeChatLinesWhere((l) => l.event.who.login === login);
    this.removeNeedsWhere((n) => n.event.who.login === login);
    this.pending = this.pending.filter((e) => e.login !== login);
    this.giftGroups = this.giftGroups.filter((g) => g.gifter !== login);
    this.supporters.remove(login);
    // A roll that is waiting or playing loses them too (its pages are read each frame).
    if (this.roll !== null) {
      const lines = this.roll.lines.filter((l) => l.login !== login);
      if (lines.length !== this.roll.lines.length) this.roll = { ...this.roll, lines, total: this.roll.total - 1 };
    }
    // A timed-out supporter's card is cut short; the next tick shows what is waiting.
    if (this.current && this.current.entry.login === login) this.current = null;
  }

  /** Was this event deleted, or its author cleared, before it arrived? */
  private isRetracted(ev: Exclude<ChatEvent, Deleted | Cleared>): boolean {
    if (this.deletedIds.includes(ev.id)) return true;
    const clearedAt = this.clearedLogins.get(ev.who.login);
    if (clearedAt !== undefined && ev.at <= clearedAt) return true;
    if (ev.kind === "chat" && ev.at <= this.clearedAllAt) return true;
    return false;
  }

  // ---- small helpers ----

  private cue(kind: SoundKind, tier: Tier): void {
    if (this.focusOn || !this.settings.sound) return;
    this.sounds.push({ kind, tier });
    if (this.sounds.length > SOUND_CAP) this.sounds.shift();
  }

  private pushRain(color: string | null, big: boolean): void {
    this.rain.push({ color, big });
    if (this.rain.length > RAIN_CAP) this.rain.shift();
  }

  private countRate(now: number): void {
    const sec = Math.floor(now / 1000);
    const slot = ((sec % RATE_WINDOW_S) + RATE_WINDOW_S) % RATE_WINDOW_S;
    if (this.rateSec[slot] !== sec) {
      this.rateSec[slot] = sec;
      this.rateCount[slot] = 0;
    }
    this.rateCount[slot]++;
  }

  private revealedBetween(from: number, to: number): boolean {
    for (const l of this.ring) if (l.visibleAt > from && l.visibleAt <= to) return true;
    for (const n of this.needs) if (n.visibleAt > from && n.visibleAt <= to) return true;
    return false;
  }
}
