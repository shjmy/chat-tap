// The running app: feeds chat from the chosen source into the model, draws both screens, plays the
// chimes and handles the buttons. Everything pure lives in src/core and src/views; this file owns
// the timers, the input listener and the requests.

import manifest from "../appmeta/manifest.json";
import { clear, draw, play, readSettings } from "./api.ts";
import { inboxStatus, pollInbox, INBOX_POLL_MS, type InboxStatus } from "./inbox.ts";
import { pollRobotty } from "./robotty.ts";
import { Classifier, isMention, modSignal } from "../core/classify.ts";
import { DEMO_BLOCKED_WORDS, DEMO_CHANNEL, DEMO_CREDITS_AT_MS, DEMO_LOOP_MS, DEMO_SCRIPT, demoLine } from "../core/demo.ts";
import { WordFilter } from "../core/filter.ts";
import { toChatEvent } from "../core/inbox.ts";
import { ChatModel, type SoundCue } from "../core/model.ts";
import { createPoller, type PollerState, type PollStatus } from "../core/poller.ts";
import { parseSettings } from "../core/settings.ts";
import { sanitize } from "../core/text.ts";
import { holdMs, tierOf } from "../core/tiers.ts";
import {
  BADGE_BROADCASTER,
  BADGE_MOD,
  BADGE_SUB,
  BADGE_VIP,
  type ChatEvent,
  type FrontCard,
  type Settings,
  type Who,
} from "../core/types.ts";
import { backScene, chatRow, queueRow, tickerOf, type BackView, type ChatRow, type ConnState, type QueueRow } from "../views/back.ts";
import { diffScene, type El } from "../views/el.ts";
import { exitMs, frontScene, type FrontMode, type Ticker } from "../views/front.ts";
import { addDrop, createRain, stepRain } from "../views/rain.ts";

const APP = manifest.id;

/** Frame pace while something moves; settled screens redraw about once a second. */
const FRAME_MS = 125;
const SETTLED_MS = 1000;
/** Cards animate (entrance, flash, gift roll) for this long after they appear. */
const CARD_ANIM_MS = 1500;
/** The "hype" style's entrance runs longer: build-up, the name alone, the count-up and the sparks. */
const HYPE_ANIM_MS = 3000;
/** The back is rebuilt about once a second while chat moves (it costs tens of ms); a button redraws it at once. */
const BACK_MIN_MS = 1000;
/** With nothing new, the back is still rebuilt this often (the chat rate in the status strip). */
const BACK_IDLE_MS = 5000;
/** Chimes never overlap: at most one every this many ms. */
const SOUND_GAP_MS = 900;
/** A card that has been on screen this long is the "first time" "HI" card's hold. */
const FIRST_HOLD_MS = 3000;

const HIDDEN = "(hidden)";
/** Cheermote words in a cheer's text, such as "Cheer100" or "Kappa5000". */
const CHEERMOTE = /(^|\s)[A-Za-z]+\d+(?=\s|$)/g;

function report(tag: string): (e: unknown) => void {
  return (e: unknown) => console.error(`chattap ${tag}: ${String((e as { message?: string } | null)?.message ?? e)}`);
}

/** Which chime a cue plays, or null for none. Thanks and focus notices are the streamer's own action: silent. */
function soundFor(cue: SoundCue): string | null {
  switch (cue.kind) {
    case "first":
      return "sounds/hi.snd";
    case "mod":
      return "sounds/mod.snd";
    case "cheer":
    case "sub":
    case "gift":
    case "raid":
      return cue.tier >= 4 ? "sounds/fanfare.snd" : cue.tier === 3 ? "sounds/chime3.snd" : "sounds/chime.snd";
    default:
      return null;
  }
}

/** Loudest first: the cue that wins when several arrive together. */
function soundRank(cue: SoundCue): number {
  if (cue.kind === "mod") return 100;
  if (cue.kind === "first") return 1;
  return cue.kind === "thanks" || cue.kind === "focus" ? 0 : 10 + cue.tier;
}

function connOf(status: PollStatus): ConnState {
  switch (status) {
    case "live":
    case "stale":
      return "live";
    case "quiet":
      return "quiet";
    case "starting":
    case "joining":
      return "joining";
    default:
      return "offline";
  }
}

function inboxConn(status: InboxStatus): ConnState {
  if (status === "starting") return "joining";
  return status === "ok" ? "live" : "offline";
}

/** Whether a chatter's text may be shown under the "show message text from" setting. */
function textAllowed(who: Who, settings: Settings): boolean {
  if (settings.textFrom === "everyone") return true;
  const mods = BADGE_MOD | BADGE_BROADCASTER;
  if (settings.textFrom === "mods") return (who.badges & mods) !== 0;
  return (who.badges & (mods | BADGE_VIP | BADGE_SUB)) !== 0;
}

/** Rows the back's chat page can show at most; only these are built. */
const CHAT_ROWS = 12;
const NO_QUEUE_ROW: QueueRow = { id: "", reason: "first", tag: "", name: "", text: "", viewerText: false, held: false };
const NO_CHAT_ROW: ChatRow = { id: "", name: "", text: "", paid: false, tag: "", viewerText: false, held: false };

/**
 * Maps only items from..to-1 and fills the rest with a placeholder: the views read the length and the
 * rows near the selection, and building every row (filter, wrap) is too slow on the bar.
 */
function windowed<T, R>(items: readonly T[], from: number, to: number, map: (item: T) => R, filler: R): R[] {
  const out: R[] = new Array(items.length);
  for (let i = 0; i < items.length; i++) out[i] = i >= from && i < to ? map(items[i]) : filler;
  return out;
}

export async function start(): Promise<void> {
  const settings = parseSettings(await readSettings(APP));
  const demo = settings.source === "demo" || (settings.source === "twitch" && settings.channel === "");
  const myName = demo ? DEMO_CHANNEL : settings.myName !== "" ? settings.myName : settings.channel;
  const filter = new WordFilter(demo ? settings.blockedWords.concat(DEMO_BLOCKED_WORDS) : settings.blockedWords);
  const classifier = new Classifier();

  const model = new ChatModel({
    settings,
    tierOf,
    holdMs: (tier, kind) => (kind === "first" ? FIRST_HOLD_MS : holdMs(tier)),
    isMention: (text) => isMention(text, myName),
    modSignal: (msg) => modSignal(msg) !== null,
  });

  const rain = createRain(Date.now() & 0xffff);
  console.log(`chattap: start ${demo ? "demo" : settings.source} ${settings.channel}`);

  // ---- sources ----

  let poller: PollerState | null = settings.source === "twitch" && !demo ? createPoller(settings.channel, Date.now()) : null;
  let pollStatus: PollStatus = "starting";
  let inboxState: InboxStatus | null = null;
  let nextInboxAt = 0;
  let demoStart = Date.now();
  let demoLoop = 0;
  let demoIndex = 0;
  /** The pass whose end credits have been queued. */
  let demoCreditsLoop = -1;

  /** Names go through the word filter once, as events arrive, so both screens get the safe name. */
  const safeWho = (who: Who): Who => {
    const name = filter.safeName(who.name);
    return name === who.name ? who : { login: who.login, name, color: who.color, badges: who.badges };
  };

  const ingest = (ev: ChatEvent | null, now: number): void => {
    if (ev === null) return;
    if (ev.kind === "deleted" || ev.kind === "cleared") {
      model.ingest(ev, now);
      backDirty = true;
      cutNow = true;
      return;
    }
    const who = safeWho(ev.who);
    model.ingest(who === ev.who ? ev : { ...ev, who }, now);
    backDirty = true;
  };

  const pumpDemo = (now: number): void => {
    // After a clock jump, start the script over instead of replaying every missed line in one frame.
    if (now - demoStart > DEMO_LOOP_MS) {
      demoStart = now;
      demoIndex = 0;
      demoLoop++;
    }
    // The show's ending: the credits roll once the last card has played.
    if (demoCreditsLoop !== demoLoop && now - demoStart >= DEMO_CREDITS_AT_MS) {
      demoCreditsLoop = demoLoop;
      model.rollCredits(now);
    }
    while (now - demoStart >= DEMO_SCRIPT[demoIndex].afterMs) {
      // Each pass is a new show with a new audience (the last one's credits have rolled by now).
      if (demoIndex === 0) model.resetSupporters();
      ingest(classifier.classify(demoLine(demoIndex, now, demoLoop), { myName, cursor: 0, now }), now);
      demoIndex++;
      if (demoIndex >= DEMO_SCRIPT.length) {
        demoIndex = 0;
        demoLoop++;
        demoStart += DEMO_LOOP_MS;
      }
    }
  };

  const pumpTwitch = (now: number): void => {
    if (poller === null) return;
    void pollRobotty(poller, now)
      .then((step) => {
        if (step === null) return;
        poller = step.state;
        if (step.status !== pollStatus) backDirty = true;
        pollStatus = step.status;
        const t = Date.now();
        // The first reply is history from before launch: it only fills the running chat.
        const cursor = step.backfill ? Number.MAX_SAFE_INTEGER : 0;
        for (const line of step.lines) ingest(classifier.classify(line, { myName, cursor, now: t }), t);
      })
      .catch(report("poll"));
  };

  const pumpInbox = (now: number): void => {
    if (now < nextInboxAt) return;
    nextInboxAt = now + INBOX_POLL_MS;
    void pollInbox(now)
      .then((result) => {
        if (result === null) return;
        if (result.status !== inboxState) backDirty = true;
        inboxState = result.status;
        const t = Date.now();
        for (const e of result.events) {
          // Streamer.bot's Stream Offline: roll the end credits (never for a file from before the start).
          if (e.kind === "end") {
            if (!e.backfill) model.rollCredits(t);
            continue;
          }
          ingest(toChatEvent(e), t);
        }
      })
      .catch(report("inbox"));
  };

  // ---- drawing ----

  let drawnFront: El[] = [];
  let drawnBack: El[] = [];
  let nextBack: El[] = [];
  let drawing = false;
  let lastFrontAt = 0;
  let lastBackAt = 0;
  let backDirty = true;
  /** A button was pressed: redraw the back on the next frame. */
  let pressed = false;
  let lastSoundAt = 0;
  let lastStep = Date.now();
  /** The card on the front (it stays here while its exit plays), when it first showed, and when it began to leave. */
  let shownCard: FrontCard | null = null;
  let cardStartAt = 0;
  let leavingAt = 0;
  /** A delete or timeout arrived: the card on screen leaves without its exit. */
  let cutNow = false;
  /** A card is entering or leaving: the back waits so the animation gets every frame. */
  let entering = false;
  let shownAmount = 0;
  let rollFrom = 0;
  let rollAt = 0;

  // Cleaning (word filter, ASCII) is slow on the bar, so each message is cleaned once.
  const cleaned = new Map<string, string>();
  const clean = (raw: string, ev: { id: string; kind: string; who: Who }): string => {
    let text = cleaned.get(ev.id);
    if (text === undefined) {
      if (cleaned.size >= 120) cleaned.clear();
      text = cleanText(raw, ev);
      cleaned.set(ev.id, text);
    }
    return text;
  };
  const cleanText = (raw: string, ev: { kind: string; who: Who }): string => {
    if (!textAllowed(ev.who, settings)) return HIDDEN;
    // "Cheer100 great run" -> "great run": the amount is already in the tag.
    if (ev.kind === "cheer") raw = raw.replace(CHEERMOTE, " ");
    // A mod's "!tap mic is muted" reads as "mic is muted" next to its MOD tag.
    const mod = (ev.who.badges & (BADGE_MOD | BADGE_BROADCASTER)) !== 0 && raw.slice(0, 5).toLowerCase() === "!tap ";
    return sanitize(filter.mask(mod ? raw.slice(5) : raw));
  };

  const conn = (): ConnState => {
    if (demo) return "demo";
    // inboxStatus() rather than the last poll's result, so a call that hangs shows as offline.
    return settings.source === "inbox" ? inboxConn(inboxStatus()) : connOf(pollStatus);
  };

  const buildBack = (now: number): El[] => {
    const status = model.status(now);
    const chat = model.chat;
    const onQueue = model.page === "queue";
    const sel = Math.max(0, model.selected);
    const bottom = chat.lines.length - 1 - Math.max(0, chat.offset);
    const view: BackView = {
      status: { channel: demo ? "" : settings.channel, conn: conn(), waiting: status.waiting, focus: model.focused, privacy: model.privacy },
      page: model.page,
      queue: onQueue ? windowed(model.queue, sel, sel + 3, (q) => queueRow(q, clean, now, q.visibleAt), NO_QUEUE_ROW) : [],
      selected: model.selected,
      chat: onQueue ? [] : windowed(chat.lines, bottom - CHAT_ROWS, bottom + 1, (l) => chatRow(l.event, clean, now, l.visibleAt), NO_CHAT_ROW),
      chatOffset: chat.offset,
      newCount: chat.newCount,
      paused: chat.paused,
      chatPerMinute: status.chatPerMinute,
    };
    return backScene(view, now).elements;
  };

  /** "Facing me": the selected queue item (or the first one while on the chat page) for the front. */
  const buildTicker = (now: number): Ticker | null => {
    const queue = model.queue;
    if (settings.faces !== "me" || queue.length === 0 || model.focused) return null;
    const i = Math.min(queue.length - 1, Math.max(0, model.page === "queue" ? model.selected : 0));
    const item = queue[i];
    return tickerOf(item, queueRow(item, clean, now, item.visibleAt), queue.length - 1, model.privacy);
  };

  const buildFront = (now: number): { elements: El[]; moving: boolean } => {
    const style = settings.animations;
    const animMs = style === "hype" ? HYPE_ANIM_MS : CARD_ANIM_MS;
    let card = model.currentCard;

    // A card that ends plays its exit first (unless a delete or timeout must cut it at once).
    if (shownCard !== null && (card === null || card.id !== shownCard.id) && leavingAt === 0 && !cutNow && exitMs(style, shownCard) > 0) {
      leavingAt = now;
    }
    cutNow = false;
    let exitAge: number | undefined;
    if (leavingAt > 0 && shownCard !== null && now - leavingAt < exitMs(style, shownCard)) {
      exitAge = now - leavingAt;
      card = shownCard;
    } else {
      if (leavingAt > 0) shownCard = null; // its exit has played
      leavingAt = 0;
    }

    if (card !== null && (shownCard === null || card.id !== shownCard.id)) {
      shownCard = card;
      cardStartAt = now;
      shownAmount = card.amount;
      rollFrom = 0;
    } else if (card !== null && exitAge === undefined && card.amount !== shownAmount) {
      // A gift bomb grew while on screen: roll the counter from the old value.
      rollFrom = shownAmount;
      rollAt = now;
      shownAmount = card.amount;
      shownCard = card;
    }
    if (card === null) shownCard = null;
    const age = card === null ? 0 : now - cardStartAt;
    entering = exitAge !== undefined || (card !== null && age < animMs);
    const mode: FrontMode = demo ? "demo" : conn() === "offline" ? "offline" : "live";
    const elements = frontScene(
      {
        card,
        cardAgeMs: age,
        waiting: model.pendingCount,
        rollFrom: rollFrom > 0 ? rollFrom : undefined,
        rollAgeMs: rollFrom > 0 ? now - rollAt : undefined,
        rain,
        mode,
        chatActive: model.status(now).chatPerMinute > 0,
        channel: demo ? "" : settings.channel,
        hasChat: rain.dropped > 0 || model.chat.lines.length > 0,
        ticker: buildTicker(now),
        style,
        exitAgeMs: exitAge,
        credits: card !== null && card.kind === "credits" ? model.credits : null,
      },
      now,
    ).elements;
    const moving =
      card === null
        ? rain.falling.length > 0
        : entering || card.tier >= 4 || card.kind === "credits" || (rollFrom > 0 && now - rollAt < CARD_ANIM_MS);
    return { elements, moving };
  };

  const playSounds = (now: number): void => {
    const cues = model.drainSounds();
    if (cues.length === 0 || now - lastSoundAt < SOUND_GAP_MS) return;
    let best = cues[0];
    for (const c of cues) if (soundRank(c) > soundRank(best)) best = c;
    const path = soundFor(best);
    if (path === null) return;
    lastSoundAt = now;
    void play(APP, path).catch(report("sound"));
  };

  let frontMoving = true;

  const frame = (): void => {
    const now = Date.now();
    if (demo) pumpDemo(now);
    else if (settings.source === "inbox") pumpInbox(now);
    else pumpTwitch(now);

    if (model.tick(now)) {
      backDirty = true;
      lastFrontAt = 0;
    }
    for (const d of model.drainRain()) addDrop(rain, d.color, d.big);
    stepRain(rain, now - lastStep);
    lastStep = now;
    if (settings.sound) playSounds(now);
    else model.drainSounds();

    if (drawing) return;
    const frontDue = frontMoving || rain.falling.length > 0 || now - lastFrontAt >= SETTLED_MS;
    // While a card enters the front gets every frame; the back waits unless a button was pressed.
    const backDue = pressed || (!entering && (backDirty || now - lastBackAt >= BACK_IDLE_MS) && now - lastBackAt >= BACK_MIN_MS);
    if (!frontDue && !backDue) return;

    let front = drawnFront;
    if (frontDue) {
      const built = buildFront(now);
      front = built.elements;
      frontMoving = built.moving;
      lastFrontAt = now;
    }
    if (backDue) {
      nextBack = buildBack(now);
      backDirty = false;
      pressed = false;
      lastBackAt = now;
    }
    const back = backDue ? nextBack : drawnBack;
    const f = diffScene(drawnFront, front);
    const b = diffScene(drawnBack, back);
    const toDraw = f.draw.concat(b.draw);
    const toClear = f.clear.concat(b.clear);
    if (toDraw.length === 0 && toClear.length === 0) return;

    drawing = true;
    const work = async (): Promise<void> => {
      if (toClear.length > 0) await clear(APP, toClear);
      if (toDraw.length > 0) await draw(APP, toDraw);
    };
    work()
      .then(() => {
        drawnFront = front;
        drawnBack = back;
      })
      .catch((e: unknown) => {
        report("draw")(e);
        // The screen is in an unknown state. Clear all of the app's elements (clearing ids one by one would
        // fail on any id that is already gone), then send everything again next frame.
        return clear(APP)
          .catch(() => undefined) // "not displaying anything" is fine here
          .then(() => {
            drawnFront = [];
            drawnBack = [];
            backDirty = true;
          });
      })
      .then(() => {
        drawing = false;
      });
  };

  const safeFrame = (): void => {
    try {
      frame();
    } catch (e) {
      report("frame")(e);
    }
  };

  const timer = setInterval(safeFrame, FRAME_MS);
  safeFrame();

  // ---- buttons ----

  let stopped = false;
  const unbind = listen("input", (event) => {
    if (stopped) return;
    const now = Date.now();
    if (event.key === "encoder") {
      model.scroll(event.delta > 0 ? 1 : -1);
    } else if (event.key === "ok" && event.action === "short") {
      model.handleTop(now);
    } else if (event.key === "ok" && event.action === "long") {
      // With nobody left to thank one by one, a long press rolls the end credits.
      if (model.clearPaid(now) === 0) model.rollCredits(now);
    } else if (event.key === "start" && event.action === "short") {
      model.setFocus(!model.focused, now);
    } else if (event.key === "start" && event.action === "long") {
      model.setPrivate(!model.privacy);
    } else if (event.key === "back" && event.action === "short") {
      stopped = true;
      clearInterval(timer);
      // Not detached inside the handler itself: the app would stop while this callback runs.
      setTimeout(unbind, 0);
      return;
    } else {
      return;
    }
    pressed = true;
    lastFrontAt = 0;
  });
}
