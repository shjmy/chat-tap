import { test } from "node:test";
import assert from "node:assert/strict";
import { Classifier, isMention, modSignal } from "../src/core/classify.ts";
import { DEMO_BLOCKED_WORDS, DEMO_CHANNEL, DEMO_LOOP_MS, DEMO_SCRIPT, demoLine } from "../src/core/demo.ts";
import { WordFilter } from "../src/core/filter.ts";
import { parseIrc } from "../src/core/irc.ts";
import type { ChatEvent } from "../src/core/types.ts";

function playLoop(loop: number, start: number): ChatEvent[] {
  const c = new Classifier();
  const events: ChatEvent[] = [];
  DEMO_SCRIPT.forEach((step, i) => {
    const e = c.classify(demoLine(i, start + step.afterMs, loop), { myName: DEMO_CHANNEL, cursor: start - 1 });
    assert.ok(e, `line ${i} classified: ${step.line}`);
    events.push(e);
  });
  return events;
}

test("the script is sorted, fits the loop and targets the demo channel", () => {
  let last = 0;
  for (const step of DEMO_SCRIPT) {
    assert.ok(step.afterMs >= last);
    assert.ok(step.afterMs < DEMO_LOOP_MS);
    last = step.afterMs;
  }
  for (let i = 0; i < DEMO_SCRIPT.length; i++) {
    assert.equal(parseIrc(demoLine(i, 1, 0))?.channel, DEMO_CHANNEL);
  }
});

test("every demo line classifies and the showreel hits every event", () => {
  const events = playLoop(0, 1_000_000);
  const chats = events.filter((e) => e.kind === "chat");
  assert.ok(chats.length >= 40, `steady chat (${chats.length})`);
  assert.ok(events.every((e) => !("backfill" in e) || !e.backfill), "nothing is backfill");

  assert.ok(chats.some((e) => e.first), "first-time chatter");
  assert.ok(chats.some((e) => e.highlighted), "highlighted message");
  assert.ok(chats.some((e) => isMention(e.text, DEMO_CHANNEL)), "mention");
  assert.ok(chats.some((e) => modSignal(e) === "mic is muted"), "mod signal");
  assert.ok(chats.some((e) => e.who.login === "zoe_plays" && e.who.name === "zoe_plays"), "non-ASCII name falls back");

  const bits = events.flatMap((e) => (e.kind === "cheer" ? [e.bits] : []));
  assert.deepEqual(bits, [1, 100, 1000, 5000, 10000]);

  const subs = events.filter((e) => e.kind === "sub");
  assert.ok(subs.some((e) => e.months === 1 && e.text === ""), "new sub");
  assert.ok(subs.some((e) => e.months > 1 && e.text !== ""), "resub with a message");

  const gifts = events.filter((e) => e.kind === "gift");
  const bombs = gifts.filter((e) => e.count === 20 && !e.partOfBomb);
  assert.equal(bombs.length, 1, "one 20-gift bomb");
  const recipients = gifts.filter((e) => e.partOfBomb && e.originId === bombs[0].originId);
  assert.equal(recipients.length, 20, "20 recipient lines dropped as part of the bomb");

  assert.ok(events.some((e) => e.kind === "raid" && e.viewers === 250), "raid of 250");

  const filter = new WordFilter(DEMO_BLOCKED_WORDS);
  const blocked = chats.filter((e) => filter.isBlocked(e.text));
  assert.equal(blocked.length, 1, "one message with a blocked word");
  assert.ok(!new WordFilter().isBlocked(blocked[0].text), "the demo word is not built in");

  const deleted = events.filter((e) => e.kind === "deleted");
  assert.equal(deleted.length, 1);
  const target = deleted[0].kind === "deleted" ? deleted[0].targetId : "";
  const victim = chats.find((e) => e.id === target);
  assert.ok(victim, "CLEARMSG targets a message shown earlier");
  assert.ok(deleted[0].at - victim.at >= 500 && deleted[0].at - victim.at <= 2000, "deleted about a second later");

  const ids = new Set(events.map((e) => e.id));
  assert.equal(ids.size, events.length, "ids are unique");
});

test("ids and bomb ids change per loop", () => {
  const a = playLoop(0, 1000);
  const b = playLoop(1, 1000 + DEMO_LOOP_MS);
  const aIds = new Set(a.map((e) => e.id));
  assert.ok(b.every((e) => !aIds.has(e.id)));
  const bombA = a.find((e) => e.kind === "gift" && e.count === 20);
  const bombB = b.find((e) => e.kind === "gift" && e.count === 20);
  assert.ok(bombA?.kind === "gift" && bombB?.kind === "gift");
  assert.notEqual(bombA.originId, bombB.originId);
});
