// End credits: who is in them, in what order, how long they run, and how the model and the front play them.
import { test } from "node:test";
import assert from "node:assert/strict";

import { Classifier } from "../src/core/classify.ts";
import { CREDITS_END_MS, CREDITS_MAX_PAGES, CREDITS_TITLE_MS, creditsDuration, creditsPageAt, creditsPages, Supporters } from "../src/core/credits.ts";
import { DEMO_CHANNEL, DEMO_CREDITS_AT_MS, DEMO_LOOP_MS, DEMO_SCRIPT, demoLine } from "../src/core/demo.ts";
import { parseInboxLine, toChatEvent } from "../src/core/inbox.ts";
import { ChatModel } from "../src/core/model.ts";
import { holdMs, MAX_HOLD_MS, tierOf } from "../src/core/tiers.ts";
import { DEFAULT_SETTINGS, type Settings } from "../src/core/types.ts";
import type { El } from "../src/views/el.ts";
import { frontScene, type FrontView } from "../src/views/front.ts";
import { createRain } from "../src/views/rain.ts";
import { cheer, cleared, gift, raid, sub } from "./support/events.ts";

const T0 = 1_000_000;

function makeModel(settings: Partial<Settings> = {}): ChatModel {
  return new ChatModel({ settings: { ...DEFAULT_SETTINGS, ...settings }, tierOf, holdMs: (tier) => holdMs(tier), modSignal: () => false });
}

function texts(els: readonly El[]): string {
  return els
    .filter((e) => e.type === "text")
    .map((e) => (e as { text: string }).text)
    .join(" | ");
}

// ---- who is in them ----

test("supporters add up per person and the biggest thing they did shows", () => {
  const s = new Supporters();
  s.add(cheer("alice", 50), "ALICE");
  s.add(cheer("alice", 60), "ALICE");
  s.add(sub("bob", 3), "BOB");
  s.add(gift("bob", 20), "BOB");
  s.add(raid("cara", 12), "CARA");
  const roll = s.roll(true);
  assert.equal(roll.total, 3);
  // Bob's 20 gifts (tier 4) beat his sub; Alice's 110 bits are tier 2, Cara's raid of 12 is tier 2 too.
  assert.deepEqual(
    roll.lines.map((l) => [l.name, l.kind, l.amount, l.tier]),
    [
      ["BOB", "gift", 20, 4],
      ["ALICE", "cheer", 110, 2],
      ["CARA", "raid", 12, 2],
    ],
  );
});

test("past the page limit the rest are AND N MORE; names off keeps only the count", () => {
  const s = new Supporters();
  for (let i = 0; i < CREDITS_MAX_PAGES + 5; i++) s.add(cheer("fan" + i, 10 + i), "FAN" + i);
  const roll = s.roll(true);
  assert.equal(roll.lines.length, CREDITS_MAX_PAGES);
  assert.equal(roll.more, 5);
  assert.equal(roll.lines[0].name, "FAN" + (CREDITS_MAX_PAGES + 4)); // the biggest first
  const pages = creditsPages(roll).map((p) => p.kind);
  assert.deepEqual([pages[0], pages[pages.length - 2], pages[pages.length - 1]], ["title", "more", "end"]);

  const off = s.roll(false);
  assert.equal(off.lines.length, 0);
  assert.deepEqual(creditsPages(off).map((p) => p.kind), ["title", "count", "end"]);
});

test("no supporters: just THANKS FOR WATCHING", () => {
  const roll = new Supporters().roll(true);
  assert.deepEqual(creditsPages(roll).map((p) => p.kind), ["end"]);
  assert.equal(creditsDuration(roll), CREDITS_END_MS);
});

test("pages follow each other and the last one holds", () => {
  const s = new Supporters();
  s.add(cheer("alice", 100), "ALICE");
  const pages = creditsPages(s.roll(true));
  assert.deepEqual(creditsPageAt(pages, 0), { index: 0, since: 0 });
  assert.deepEqual(creditsPageAt(pages, CREDITS_TITLE_MS + 10), { index: 1, since: 10 });
  assert.equal(creditsPageAt(pages, 999_999).index, pages.length - 1);
});

// ---- the model ----

test("the model counts live supporters, not history or a bomb's single gifts, and drops timed-out ones", () => {
  const m = makeModel();
  m.ingest(cheer("alice", 100), T0);
  m.ingest(cheer("old", 5000, { backfill: true }), T0);
  m.ingest(gift("kai", 20, { originId: "b1" }), T0);
  m.ingest(gift("kai", 1, { originId: "b1", partOfBomb: true }), T0);
  m.ingest(sub("troll"), T0);
  m.ingest(cleared("troll"), T0 + 1);
  assert.equal(m.supporterCount, 2);
  assert.ok(m.rollCredits(T0 + 2));
  const roll = m.credits;
  assert.deepEqual(roll?.lines.map((l) => [l.name, l.amount]), [
    ["KAI", 20],
    ["ALICE", 100],
  ]);
});

test("the credits wait for the cards ahead, run to their end, and OK stops them", () => {
  const m = makeModel();
  m.ingest(cheer("alice", 10000), T0); // top tier: held until OK, at most MAX_HOLD_MS
  m.tick(T0);
  assert.ok(m.rollCredits(T0 + 10));
  assert.equal(m.rollCredits(T0 + 20), false, "one roll at a time");
  m.tick(T0 + 100);
  assert.equal(m.currentCard?.kind, "cheer");
  m.ingest(sub("bob"), T0 + 200); // a later supporter still plays before the credits
  m.tick(T0 + MAX_HOLD_MS);
  assert.equal(m.currentCard?.kind, "sub");
  m.tick(T0 + MAX_HOLD_MS + 10_000);
  const card = m.currentCard;
  assert.equal(card?.kind, "credits");
  assert.ok((card?.holdMs ?? 0) > MAX_HOLD_MS || creditsDuration(m.credits!) === card?.holdMs);
  // Still there just before its end.
  m.tick(T0 + MAX_HOLD_MS + 10_000 + (card?.holdMs ?? 0) - 1);
  assert.equal(m.currentCard?.kind, "credits");
  m.handleTop(T0 + MAX_HOLD_MS + 10_500 + 1);
  assert.equal(m.currentCard, null);
});

test("a roll that waits behind cards includes supporters who arrive meanwhile", () => {
  const m = makeModel();
  m.ingest(cheer("alice", 100), T0);
  m.tick(T0);
  m.rollCredits(T0 + 10);
  m.ingest(cheer("bob", 5000), T0 + 20);
  for (let t = T0 + 100; t < T0 + 60_000 && m.currentCard?.kind !== "credits"; t += 1000) m.tick(t);
  assert.equal(m.currentCard?.kind, "credits");
  assert.deepEqual(m.credits?.lines.map((l) => l.name), ["BOB", "ALICE"]);
  assert.equal(m.currentCard?.holdMs, creditsDuration(m.credits!));
});

test("no credits while focused", () => {
  const m = makeModel();
  m.setFocus(true, T0);
  assert.equal(m.rollCredits(T0), false);
});

// ---- the front ----

function creditsView(m: ChatModel, age: number): FrontView {
  return {
    card: m.currentCard,
    cardAgeMs: age,
    waiting: 0,
    rain: createRain(1),
    mode: "live",
    chatActive: true,
    channel: "test_channel",
    hasChat: true,
    credits: m.credits,
  };
}

/** Plays every card ahead, then starts the credits. */
function rollNow(m: ChatModel): void {
  let t = T0;
  for (let i = 0; i < 10; i++, t += 20_000) m.tick(t);
  m.rollCredits(t);
  m.tick(t + 1);
}

test("the front rolls the title, each supporter, then THANKS FOR WATCHING", () => {
  const m = makeModel();
  m.ingest(cheer("pixelfan", 1000, { text: "Cheer1000 secret viewer words" }), T0);
  m.ingest(sub("oakleaf", 14), T0);
  rollNow(m);
  assert.equal(m.currentCard?.kind, "credits");
  const at = (age: number) => texts(frontScene(creditsView(m, age), 0).elements);
  assert.match(at(0), /TONIGHT'S \| SUPPORTERS/);
  assert.match(at(CREDITS_TITLE_MS + 500), /PIXELFAN \| 1,000 \|  BITS/);
  assert.match(at(999_999), /THANKS FOR \| WATCHING/);
  // Viewer text never shows.
  for (let age = 0; age < 20_000; age += 125) assert.doesNotMatch(at(age), /secret/);
});

test("while a page slides in, the old one slides out with its own element ids", () => {
  const m = makeModel();
  m.ingest(cheer("pixelfan", 1000), T0);
  rollNow(m);
  const els = frontScene(creditsView(m, CREDITS_TITLE_MS + 100), 0).elements;
  const ids = els.map((e) => e.id);
  assert.equal(new Set(ids).size, ids.length, "no duplicate ids");
  assert.ok(ids.some((id) => id.startsWith("f.c0.")) && ids.some((id) => id.startsWith("f.c1.")));
  // The title is on its way up and out.
  const titleY = (list: readonly El[]) => list.find((e) => e.type === "text" && (e as { text: string }).text === "SUPPORTERS")?.y ?? NaN;
  assert.ok(titleY(els) < titleY(frontScene(creditsView(m, 0), 0).elements));
});

// ---- the triggers ----

test("the inbox's end line rolls the credits (it is not a chat event)", () => {
  const ev = parseInboxLine("v1|end|tw||||0||", T0);
  assert.equal(ev?.kind, "end");
  assert.equal(toChatEvent(ev!), null);
});

test("the demo's credits come after its last paid card and end before the next pass", () => {
  const c = new Classifier();
  const m = makeModel({ channel: "" });
  let lastPaid = 0;
  DEMO_SCRIPT.forEach((step, i) => {
    const ev = c.classify(demoLine(i, T0 + step.afterMs, 0), { myName: DEMO_CHANNEL, cursor: 0 });
    if (ev === null || ev.kind === "deleted" || ev.kind === "cleared") return;
    if (ev.kind !== "chat") lastPaid = Math.max(lastPaid, step.afterMs);
    m.ingest(ev, T0 + step.afterMs);
  });
  assert.ok(DEMO_CREDITS_AT_MS > lastPaid);
  const roll = m.credits ?? (m.rollCredits(T0) && m.credits);
  assert.ok(roll);
  // The 10,000 Bits card can hold up to MAX_HOLD_MS, then the credits run, then the next pass starts.
  assert.ok(lastPaid + MAX_HOLD_MS + 1000 + creditsDuration(roll) < DEMO_LOOP_MS, `credits ${creditsDuration(roll)} ms`);
});
