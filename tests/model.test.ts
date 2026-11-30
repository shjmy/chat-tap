import { test } from "node:test";
import assert from "node:assert/strict";

import {
  CHAT_RING_SIZE,
  ChatModel,
  HOLD_BACK_MS,
  PENDING_CAP,
  QUEUE_CAP,
  CHAT_PAGE_LINES,
  RAIN_CAP,
  THANKS_HOLD_MS,
  type ModelOptions,
} from "../src/core/model.ts";
import { MAX_HOLD_MS } from "../src/core/tiers.ts";
import type { CardKind, PaidEvent, Settings, Tier } from "../src/core/types.ts";
import { DEFAULT_SETTINGS } from "../src/core/types.ts";
import { chat, cheer, cleared, deleted, gift, mod, raid, sub, who } from "./support/events.ts";

// Test tables, independent of tiers.ts.
function testTier(ev: PaidEvent): Tier {
  switch (ev.kind) {
    case "cheer":
      return ev.bits >= 10000 ? 5 : ev.bits >= 1000 ? 3 : ev.bits >= 100 ? 2 : 1;
    case "sub":
      return 2;
    case "gift":
      return ev.count >= 50 ? 5 : ev.count >= 20 ? 4 : ev.count >= 5 ? 3 : 2;
    case "raid":
      return 3;
  }
}
function testHold(tier: Tier, kind: CardKind): number {
  if (kind === "first") return 2000;
  return tier === 5 ? 0 : 4000;
}

function makeModel(settings: Partial<Settings> = {}, extra: Partial<ModelOptions> = {}): ChatModel {
  return new ChatModel({
    settings: { ...DEFAULT_SETTINGS, ...settings },
    tierOf: testTier,
    holdMs: testHold,
    isMention: (text) => text.toLowerCase().includes("streamer"),
    modSignal: (m) => m.who.badges !== 0 && m.text.startsWith("!tap "),
    nameFor: (w) => (w.login === "badname" ? "A SUPPORTER" : w.name),
    ...extra,
  });
}

const T0 = 1_000_000;

// ---- front queue ----

test("a paid event becomes a card on the next tick, and leaves after its hold", () => {
  const m = makeModel();
  m.ingest(sub("alice"), T0);
  assert.equal(m.currentCard, null);
  assert.equal(m.tick(T0), true);
  assert.equal(m.currentCard?.kind, "sub");
  assert.equal(m.currentCard?.name, "ALICE");
  m.tick(T0 + 3999); // (the sub's text passes its hold-back here, which counts as a change)
  assert.equal(m.currentCard?.kind, "sub");
  assert.equal(m.tick(T0 + 4000), true);
  assert.equal(m.currentCard, null);
});

test("FIFO within a tier, highest tier jumps the queue, the shown card is never interrupted", () => {
  const m = makeModel();
  m.ingest(sub("a"), T0);
  m.tick(T0); // a on screen
  m.ingest(sub("b"), T0 + 1);
  m.ingest(sub("c"), T0 + 2);
  m.ingest(cheer("d", 1000), T0 + 3); // tier 3
  assert.equal(m.pendingCount, 3);
  m.tick(T0 + 10);
  assert.equal(m.currentCard?.name, "A");
  m.tick(T0 + 4000);
  assert.equal(m.currentCard?.name, "D");
  m.tick(T0 + 8000);
  assert.equal(m.currentCard?.name, "B");
  m.tick(T0 + 12000);
  assert.equal(m.currentCard?.name, "C");
  assert.equal(m.pendingCount, 0);
});

test("minBits: small cheers queue on the back but get no card", () => {
  const m = makeModel({ minBits: 100 });
  m.ingest(cheer("small", 50), T0);
  m.ingest(cheer("big", 100), T0);
  m.tick(T0);
  assert.equal(m.currentCard?.name, "BIG");
  assert.equal(m.pendingCount, 0);
  assert.deepEqual(
    m.queue.map((q) => [q.event.who.login, q.reason]),
    [
      ["small", "paid"],
      ["big", "paid"],
    ],
  );
});

test("names off: cards carry an empty name; nameFor is used when on", () => {
  const off = makeModel({ namesOnFront: false });
  off.ingest(cheer("alice", 500), T0);
  off.tick(T0);
  assert.equal(off.currentCard?.name, "");
  assert.equal(off.currentCard?.amount, 500);

  const on = makeModel();
  on.ingest(cheer("badname", 500), T0);
  on.tick(T0);
  assert.equal(on.currentCard?.name, "A SUPPORTER");
});

test("backfill never reaches the front or the queue, but fills the chat ring", () => {
  const m = makeModel();
  m.ingest(cheer("old", 10000, { backfill: true }), T0);
  m.ingest(sub("old2", { backfill: true }), T0);
  m.ingest(gift("old3", 50, { backfill: true }), T0);
  m.ingest(raid("old4", 300, { backfill: true }), T0);
  m.ingest(chat("old5", "hi streamer", { first: true, backfill: true }), T0);
  m.tick(T0);
  assert.equal(m.currentCard, null);
  assert.equal(m.pendingCount, 0);
  assert.equal(m.queue.length, 0);
  assert.equal(m.chat.lines.length, 3);
  assert.equal(m.status(T0).chatPerMinute, 0);
  assert.deepEqual(m.drainRain(), []);
});

test("first-time chatter: small tier-1 card when firstOnFront, and a queue item either way", () => {
  const m = makeModel();
  m.ingest(chat("newbie", "hello", { first: true }), T0);
  m.tick(T0);
  assert.equal(m.currentCard?.kind, "first");
  assert.equal(m.currentCard?.tier, 1);
  assert.equal(m.queue[0].reason, "first");

  const off = makeModel({ firstOnFront: false });
  off.ingest(chat("newbie", "hello", { first: true }), T0);
  off.tick(T0);
  assert.equal(off.currentCard, null);
  assert.equal(off.queue.length, 1);
});

test("until-OK card leaves after 15 s at most; OK on its own event dismisses it", () => {
  const m = makeModel();
  m.ingest(cheer("whale", 10000), T0);
  m.tick(T0);
  assert.equal(m.currentCard?.holdMs, 0);
  assert.equal(m.currentEndsAt, T0 + MAX_HOLD_MS);
  m.tick(T0 + MAX_HOLD_MS - 1);
  assert.notEqual(m.currentCard, null);
  m.tick(T0 + MAX_HOLD_MS);
  // The card expired; the queue item is still there for the thanks.
  assert.equal(m.currentCard, null);

  const n = makeModel();
  const ev = cheer("whale", 10000);
  n.ingest(ev, T0);
  n.tick(T0);
  assert.equal(n.handleTop(T0 + 1000), true);
  assert.equal(n.queue.length, 0);
  n.tick(T0 + 1000);
  assert.equal(n.currentCard?.kind, "thanks");
});

test("pending cap merges overflow into the +N count", () => {
  const m = makeModel();
  m.ingest(sub("first"), T0);
  m.tick(T0);
  for (let i = 0; i < PENDING_CAP + 5; i++) m.ingest(sub(`s${i}`), T0 + i);
  assert.equal(m.pendingCount, PENDING_CAP + 5);
  // The newest of the lowest priority were dropped; the oldest is still next.
  m.tick(T0 + 4000);
  assert.equal(m.currentCard?.name, "S0");
});

// ---- gifts ----

test("gift bomb: one card, per-recipient lines dropped", () => {
  const m = makeModel();
  m.ingest(gift("kai", 20, { originId: "bomb1" }), T0);
  for (let i = 0; i < 20; i++) m.ingest(gift("kai", 1, { originId: "bomb1", partOfBomb: true }), T0 + 10);
  m.tick(T0 + 10);
  assert.equal(m.currentCard?.kind, "gift");
  assert.equal(m.currentCard?.amount, 20);
  assert.equal(m.currentCard?.tier, 4);
  assert.equal(m.pendingCount, 0);
  assert.equal(m.queue.length, 1);
});

test("gift roll-up: further gifts by the same gifter within 10 s extend the card and restart its hold", () => {
  const m = makeModel();
  m.ingest(gift("kai", 5, { originId: "b1" }), T0);
  m.tick(T0);
  assert.equal(m.currentCard?.tier, 3);
  m.ingest(gift("kai", 20, { originId: "b2" }), T0 + 3000);
  assert.equal(m.currentCard?.amount, 25);
  assert.equal(m.currentCard?.tier, 4);
  assert.equal(m.currentEndsAt, T0 + 3000 + 4000);
  assert.equal(m.currentShownAt, T0);
  m.tick(T0 + 5000);
  assert.equal(m.currentCard?.amount, 25);
  // The queue item rolled up too.
  assert.equal(m.queue.length, 1);
  assert.equal((m.queue[0].event as { count: number }).count, 25);

  // Up to tier 5 = until OK.
  m.ingest(gift("kai", 30), T0 + 6000);
  assert.equal(m.currentCard?.tier, 5);
  assert.equal(m.currentEndsAt, T0 + 6000 + MAX_HOLD_MS);
});

test("gift roll-up re-opens an expired card, and a new gifter or late gift starts a new one", () => {
  const m = makeModel();
  const first = gift("kai", 5);
  m.ingest(first, T0);
  m.tick(T0);
  m.tick(T0 + 4000);
  assert.equal(m.currentCard, null);
  m.ingest(gift("kai", 5), T0 + 9000); // within 10 s of the last gift
  m.tick(T0 + 9000);
  assert.equal(m.currentCard?.id, first.id);
  assert.equal(m.currentCard?.amount, 10);

  m.ingest(gift("mo", 1), T0 + 9100);
  m.ingest(gift("kai", 1), T0 + 30000); // too late
  m.tick(T0 + 13000);
  assert.equal(m.currentCard?.name, "MO");
  m.tick(T0 + 30000);
  assert.equal(m.currentCard?.name, "KAI");
  assert.equal(m.currentCard?.amount, 1);
});

// ---- the needs-you queue ----

test("queue: mod signals on top, then oldest first; reasons", () => {
  const m = makeModel();
  m.ingest(chat("a", "hey streamer"), T0);
  m.ingest(chat("b", "hi", { first: true }), T0 + 1);
  m.ingest(chat("c", "look", { highlighted: true }), T0 + 2);
  m.ingest(chat("d", "plain"), T0 + 3);
  m.ingest(cheer("e", 1), T0 + 4);
  m.ingest(chat("m1", "!tap muted", { who: mod("m1") }), T0 + 5);
  m.ingest(chat("m2", "!tap wrap", { who: mod("m2") }), T0 + 6);
  assert.deepEqual(
    m.queue.map((q) => `${q.event.who.login}:${q.reason}`),
    ["m1:mod", "m2:mod", "a:mention", "b:first", "c:highlight", "e:paid"],
  );
  assert.deepEqual(m.drainSounds(), [
    { kind: "mod", tier: 1 },
    { kind: "mod", tier: 1 },
  ]);
});

test("queue cap drops the oldest non-paid item first", () => {
  const m = makeModel();
  m.ingest(cheer("payer", 1), T0);
  for (let i = 0; i < QUEUE_CAP; i++) m.ingest(chat(`u${i}`, "hi", { first: true }), T0 + 1 + i);
  assert.equal(m.queue.length, QUEUE_CAP);
  assert.equal(m.queue[0].event.who.login, "payer");
  assert.equal(m.queue[1].event.who.login, "u1");
});

test("OK on a paid item plays a thanks card next, ahead of normal cards", () => {
  const m = makeModel();
  m.ingest(sub("alice"), T0);
  m.ingest(sub("bob"), T0);
  m.tick(T0); // alice's card on screen
  m.handleTop(T0 + 100); // handles alice
  assert.equal(m.queue.length, 1);
  m.tick(T0 + 4000);
  assert.equal(m.currentCard?.kind, "thanks");
  assert.equal(m.currentCard?.name, "ALICE");
  assert.equal(m.currentCard?.amount, 1);
  assert.equal(m.currentCard?.holdMs, THANKS_HOLD_MS);
  m.tick(T0 + 4000 + THANKS_HOLD_MS);
  assert.equal(m.currentCard?.name, "BOB");
});

test("thanks plays next, even ahead of a waiting top-tier card; non-paid OK gives no thanks", () => {
  const m = makeModel();
  m.ingest(sub("a"), T0);
  m.tick(T0);
  m.ingest(cheer("whale", 10000), T0 + 1);
  m.ingest(chat("x", "hey streamer"), T0 + 2);
  // Queue: a (paid), whale (paid), x (mention). Handle a.
  m.handleTop(T0 + 3);
  m.tick(T0 + 4000);
  // The streamer pressed OK: the thank-you should answer at once, not after a 15 s card.
  assert.equal(m.currentCard?.kind, "thanks");
  m.tick(T0 + 4000 + THANKS_HOLD_MS);
  assert.equal(m.currentCard?.name, "WHALE");

  const n = makeModel();
  n.ingest(chat("x", "hey streamer"), T0);
  n.handleTop(T0);
  n.tick(T0);
  assert.equal(n.currentCard, null);
  assert.equal(n.handleTop(T0), false);
});

test("long OK clears all paid items with one TY ALL card", () => {
  const m = makeModel();
  m.ingest(cheer("a", 50), T0);
  m.ingest(chat("x", "hi streamer"), T0);
  m.ingest(sub("b"), T0);
  m.ingest(gift("c", 20), T0);
  m.setFocus(true, T0); // keep the front empty for this test
  m.setFocus(false, T0);
  m.tick(T0); // focus summary is not shown: nothing arrived while focused
  assert.equal(m.currentCard, null);
  assert.equal(m.clearPaid(T0 + 1), 3);
  assert.deepEqual(
    m.queue.map((q) => q.reason),
    ["mention"],
  );
  m.tick(T0 + 1);
  assert.equal(m.currentCard?.kind, "thanks");
  assert.equal(m.currentCard?.name, "");
  assert.equal(m.currentCard?.amount, 3);
  assert.equal(m.currentCard?.tier, 4);
  assert.equal(m.clearPaid(T0 + 2), 0);
});

// ---- deletes, clears, hold-back ----

test("hold-back: text is revealed only after HOLD_BACK_MS; tick reports the reveal", () => {
  const m = makeModel();
  const msg = chat("a", "hey streamer");
  m.ingest(msg, T0);
  m.tick(T0);
  assert.equal(m.isRevealed(msg.id, T0 + HOLD_BACK_MS - 1), false);
  assert.equal(m.tick(T0 + HOLD_BACK_MS - 1), false);
  assert.equal(m.tick(T0 + HOLD_BACK_MS), true);
  assert.equal(m.isRevealed(msg.id, T0 + HOLD_BACK_MS), true);
  assert.equal(m.queue[0].visibleAt, T0 + HOLD_BACK_MS);
  assert.equal(m.chat.lines[0].visibleAt, T0 + HOLD_BACK_MS);
  assert.equal(m.tick(T0 + HOLD_BACK_MS + 10), false);

  const bf = chat("b", "old", { backfill: true });
  m.ingest(bf, T0 + 5000);
  assert.equal(m.isRevealed(bf.id, T0 + 5000), true);
});

test("delete removes from ring and queue, and drops a late arrival", () => {
  const m = makeModel();
  const msg = chat("a", "hey streamer");
  m.ingest(msg, T0);
  m.ingest(deleted(msg.id), T0 + 500);
  assert.equal(m.queue.length, 0);
  assert.equal(m.chat.lines.length, 0);

  const late = chat("b", "bad words streamer");
  m.ingest(deleted(late.id), T0 + 600);
  m.ingest(late, T0 + 700);
  assert.equal(m.queue.length, 0);
  assert.equal(m.chat.lines.length, 0);
});

test("clear of a user removes their items, cuts their card short, and drops their late lines", () => {
  const m = makeModel();
  m.ingest(cheer("troll", 500, { at: T0 }), T0);
  m.ingest(sub("good", { at: T0 }), T0);
  m.ingest(chat("troll", "streamer hi", { at: T0 }), T0);
  m.tick(T0);
  assert.equal(m.currentCard?.name, "TROLL");
  m.ingest(cleared("troll", T0 + 1000), T0 + 1000);
  assert.equal(m.currentCard, null);
  assert.deepEqual(
    m.queue.map((q) => q.event.who.login),
    ["good"],
  );
  assert.ok(m.chat.lines.every((l) => l.event.who.login !== "troll"));
  assert.equal(m.tick(T0 + 1000), true);
  assert.equal(m.currentCard?.name, "GOOD");

  // A line sent before the timeout but delivered after it is dropped; one sent later is not.
  m.ingest(chat("troll", "streamer again", { at: T0 + 900 }), T0 + 1200);
  assert.equal(m.queue.length, 1);
  m.ingest(chat("troll", "streamer sorry", { at: T0 + 60000 }), T0 + 60000);
  assert.equal(m.queue.length, 2);
});

test("clear all wipes chat text but keeps paid items", () => {
  const m = makeModel();
  m.ingest(chat("a", "streamer", { at: T0 }), T0);
  m.ingest(cheer("b", 10, { at: T0 }), T0);
  m.ingest(cleared(null, T0 + 10), T0 + 10);
  assert.equal(m.chat.lines.length, 0);
  assert.deepEqual(
    m.queue.map((q) => q.reason),
    ["paid"],
  );
  m.ingest(chat("c", "streamer old", { at: T0 + 5 }), T0 + 20);
  assert.equal(m.queue.length, 1);
});

// ---- focus and privacy ----

test("focus: front idle, no sounds, events counted, summary card on release", () => {
  const m = makeModel();
  m.ingest(sub("a"), T0);
  m.tick(T0);
  m.drainSounds();
  m.setFocus(true, T0 + 100);
  assert.equal(m.focused, true);
  assert.equal(m.currentCard, null);
  m.ingest(cheer("b", 10000), T0 + 200);
  m.ingest(chat("c", "!tap muted", { who: mod("c") }), T0 + 300);
  m.ingest(chat("d", "hi", { first: true }), T0 + 400);
  m.ingest(chat("e", "plain"), T0 + 500);
  m.tick(T0 + 600);
  assert.equal(m.currentCard, null);
  assert.deepEqual(m.drainSounds(), []);
  assert.equal(m.focusedCount, 3);
  m.handleTop(T0 + 700); // OK while focused: handles, no thanks card
  m.setFocus(false, T0 + 1000);
  m.tick(T0 + 1000);
  assert.equal(m.currentCard?.kind, "focus");
  assert.equal(m.currentCard?.amount, 3);
  assert.deepEqual(m.drainSounds(), [{ kind: "focus", tier: 1 }]);
  m.tick(T0 + 6000);
  assert.equal(m.currentCard, null);
});

test("sound off: no cues; sound on: a cue when each card is shown", () => {
  const m = makeModel({ sound: false });
  m.ingest(sub("a"), T0);
  m.tick(T0);
  assert.deepEqual(m.drainSounds(), []);

  const n = makeModel();
  n.ingest(cheer("a", 1000), T0);
  assert.deepEqual(n.drainSounds(), []);
  n.tick(T0);
  assert.deepEqual(n.drainSounds(), [{ kind: "cheer", tier: 3 }]);
});

test("privacy flag", () => {
  const m = makeModel();
  assert.equal(m.privacy, false);
  m.setPrivate(true);
  assert.equal(m.privacy, true);
});

// ---- wheel, pages, running chat ----

test("wheel: queue items, then the chat page, then older chat; back again", () => {
  const m = makeModel();
  m.ingest(chat("a", "streamer 1"), T0);
  m.ingest(chat("b", "streamer 2"), T0);
  for (let i = 0; i < 12; i++) m.ingest(chat(`x${i}`, `line ${i}`), T0);
  assert.equal(m.page, "queue");
  m.scroll(1);
  assert.equal(m.selected, 1);
  m.scroll(1);
  assert.equal(m.page, "chat");
  assert.equal(m.chat.offset, 0);
  m.scroll(3);
  assert.equal(m.chat.offset, 3);
  assert.equal(m.chat.paused, true);
  m.scroll(100);
  // Stops while the oldest lines still fill the page.
  assert.equal(m.chat.offset, m.chat.lines.length - CHAT_PAGE_LINES);
  m.scroll(-100);
  assert.equal(m.page, "queue");
  assert.equal(m.selected, 0);
});

test("OK handles the selected item when the wheel moved the selection", () => {
  const m = makeModel();
  m.ingest(chat("a", "streamer"), T0);
  m.ingest(chat("b", "streamer"), T0);
  m.scroll(1);
  m.handleTop(T0);
  assert.deepEqual(
    m.queue.map((q) => q.event.who.login),
    ["a"],
  );
  assert.equal(m.selected, 0);
});

test("running chat: paused while scrolled, new lines counted as +N, view stays still", () => {
  const m = makeModel();
  for (let i = 0; i < 10; i++) m.ingest(chat(`u${i}`, `line ${i}`), T0);
  m.scroll(1); // empty queue -> chat page
  assert.equal(m.page, "chat");
  m.scroll(2);
  const bottomId = m.chat.lines[m.chat.lines.length - 1 - m.chat.offset].id;
  m.ingest(chat("n1", "new"), T0 + 1);
  m.ingest(chat("n2", "new"), T0 + 2);
  assert.equal(m.chat.newCount, 2);
  assert.equal(m.chat.offset, 4);
  assert.equal(m.chat.lines[m.chat.lines.length - 1 - m.chat.offset].id, bottomId);
  m.scroll(-1);
  assert.equal(m.chat.newCount, 2);
  m.scroll(-3);
  assert.equal(m.chat.offset, 0);
  assert.equal(m.chat.newCount, 0);
  assert.equal(m.chat.paused, false);
});

test("running chat while following: newest last, no +N", () => {
  const m = makeModel();
  m.ingest(chat("a", "1"), T0);
  m.ingest(cheer("b", 5), T0);
  m.ingest(sub("c"), T0);
  m.ingest(raid("d", 10), T0);
  m.ingest(gift("e", 1), T0);
  assert.deepEqual(
    m.chat.lines.map((l) => l.event.who.login),
    ["a", "b", "c"],
  );
  assert.equal(m.chat.newCount, 0);
});

// ---- bounds and stats ----

test("memory bounds: chat ring, rain, sounds, pending", () => {
  const m = makeModel();
  for (let i = 0; i < 500; i++) m.ingest(chat(`u${i}`, "x", { who: who(`u${i}`, { color: "#ff0000" }) }), T0 + i * 10);
  assert.equal(m.chat.lines.length, CHAT_RING_SIZE);
  assert.equal(m.chat.lines[CHAT_RING_SIZE - 1].event.who.login, "u499");
  const rain = m.drainRain();
  assert.equal(rain.length, RAIN_CAP);
  assert.deepEqual(rain[0], { color: "#ff0000", big: false });
  assert.deepEqual(m.drainRain(), []);

  for (let i = 0; i < 200; i++) m.ingest(chat(`f${i}`, "hi", { first: true }), T0);
  assert.equal(m.queue.length, QUEUE_CAP);
  assert.ok(m.pendingCount <= 200);
});

test("rain: big drops for mentions and first-timers", () => {
  const m = makeModel();
  m.ingest(chat("a", "plain"), T0);
  m.ingest(chat("b", "hey streamer"), T0);
  m.ingest(chat("c", "hi", { first: true }), T0);
  assert.deepEqual(
    m.drainRain().map((d) => d.big),
    [false, true, true],
  );
});

test("status: chat per minute, waiting, last paid", () => {
  const m = makeModel();
  m.ingest(chat("a", "1"), T0);
  m.ingest(chat("b", "2"), T0 + 30000);
  m.ingest(cheer("c", 5), T0 + 40000);
  assert.deepEqual(m.status(T0 + 40000), { chatPerMinute: 3, waiting: 1, lastPaidAt: T0 + 40000 });
  assert.equal(m.status(T0 + 61000).chatPerMinute, 2);
  assert.equal(m.status(T0 + 200000).chatPerMinute, 0);
});
