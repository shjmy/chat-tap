import { test } from "node:test";
import assert from "node:assert/strict";
import {
  BUSY_INTERVAL_MS,
  POLL_INTERVAL_MS,
  createPoller,
  FIRST_LIMIT,
  LIMIT,
  normalizeChannel,
  onError,
  onResponse,
  planRequest,
  receivedTs,
} from "../src/core/poller.ts";
import type { PollerState } from "../src/core/poller.ts";

const T0 = 1_800_000_000_000;

function line(ts: number, text = "hi"): string {
  return `@badges=;display-name=TestViewer;id=m${ts};rm-received-ts=${ts};historical=1;tmi-sent-ts=${ts - 5} :testviewer!testviewer@testviewer.tmi.twitch.tv PRIVMSG #testchan :${text}`;
}

function body(lines: string[], errorCode: string | null = null): string {
  return JSON.stringify({ messages: lines, error: errorCode, error_code: errorCode });
}

function param(url: string, name: string): string | null {
  return new URL(url).searchParams.get(name);
}

/** A poller that has taken in its first (backfill) reply with cursor `cursor`. */
function primed(cursor: number, now = T0): PollerState {
  return onResponse(createPoller("testchan", now), 200, body([line(cursor)]), now).state;
}

test("normalizeChannel strips prefixes and rejects bad names", () => {
  assert.equal(normalizeChannel("TestChan"), "testchan");
  assert.equal(normalizeChannel("  #testchan "), "testchan");
  assert.equal(normalizeChannel("@test_chan"), "test_chan");
  assert.equal(normalizeChannel("https://twitch.tv/TestChan"), "testchan");
  assert.equal(normalizeChannel("https://www.twitch.tv/testchan/videos?x=1"), "testchan");
  assert.equal(normalizeChannel("twitch.tv/testchan"), "testchan");
  assert.equal(normalizeChannel(""), "");
  assert.equal(normalizeChannel("bad name"), "");
  assert.equal(normalizeChannel("bäd"), "");
  assert.equal(normalizeChannel("a".repeat(25)), "a".repeat(25));
  assert.equal(normalizeChannel("a".repeat(26)), "");
});

test("an empty channel never polls", () => {
  const s = createPoller("  ", T0);
  assert.equal(s.status, "no_channel");
  assert.equal(planRequest(s, T0), null);
});

test("first request: small limit, due now, URL well formed", () => {
  const s = createPoller("#TestChan", T0);
  const plan = planRequest(s, T0);
  assert.ok(plan);
  assert.equal(plan.atMs, T0);
  assert.ok(plan.url.startsWith("https://recent-messages.robotty.de/api/v2/recent-messages/testchan?"));
  assert.equal(param(plan.url, "limit"), String(FIRST_LIMIT));
  assert.equal(param(plan.url, "hide_moderated_messages"), "true");
  assert.equal(param(plan.url, "hide_moderation_messages"), null);
  assert.ok(Number(param(plan.url, "after")) >= 0);
});

test("first reply is backfill and sets the cursor to the newest rm-received-ts", () => {
  const s = createPoller("testchan", T0);
  const r = onResponse(s, 200, body([line(T0 - 3000), line(T0 - 1000), line(T0 - 2000)]), T0);
  assert.equal(r.backfill, true);
  assert.equal(r.lines.length, 3);
  assert.equal(r.gap, false);
  assert.equal(r.state.cursor, T0 - 1000);
  assert.equal(r.status, "live");
  const plan = planRequest(r.state, T0);
  assert.ok(plan);
  assert.equal(plan.atMs, T0 + 5000);
  assert.equal(param(plan.url, "limit"), String(LIMIT));
  assert.equal(param(plan.url, "after"), String(T0 - 1000));
});

test("an empty first reply starts the cursor at now", () => {
  const r = onResponse(createPoller("testchan", T0), 200, body([]), T0);
  assert.equal(r.backfill, true);
  assert.equal(r.state.cursor, T0);
});

test("later replies are live and advance `after`", () => {
  let s = primed(T0 - 500);
  const r1 = onResponse(s, 200, body([line(T0 + 1000), line(T0 + 2000)]), T0 + 5000);
  assert.equal(r1.backfill, false);
  assert.deepEqual(r1.lines.map(receivedTs), [T0 + 1000, T0 + 2000]);
  s = r1.state;
  assert.equal(param(planRequest(s, T0 + 5000)!.url, "after"), String(T0 + 2000));
  // A repeated line at or before the cursor is dropped.
  const r2 = onResponse(s, 200, body([line(T0 + 2000), line(T0 + 7000)]), T0 + 10000);
  assert.deepEqual(r2.lines.map(receivedTs), [T0 + 7000]);
  assert.equal(param(planRequest(r2.state, T0)!.url, "after"), String(T0 + 7000));
});

test("rm-received-ts is found wherever it sits in the tags", () => {
  assert.equal(receivedTs(`@rm-received-ts=123;id=x :a PRIVMSG #c :t`), 123);
  assert.equal(receivedTs(`@id=x;rm-received-ts=456 :a PRIVMSG #c :t`), 456);
  assert.equal(receivedTs(`@id=x;xrm-received-ts=9 :a PRIVMSG #c :rm-received-ts=7`), null);
  assert.equal(receivedTs(`:a PRIVMSG #c :t`), null);
});

test("channel_not_joined: joining, retry after 6 s, next reply still backfill", () => {
  const s0 = createPoller("testchan", T0);
  const r = onResponse(s0, 200, body([], "channel_not_joined"), T0);
  assert.equal(r.status, "joining");
  assert.equal(planRequest(r.state, T0)!.atMs, T0 + 6000);
  assert.equal(param(planRequest(r.state, T0)!.url, "limit"), String(FIRST_LIMIT));
  const r2 = onResponse(r.state, 200, body([line(T0 + 100)]), T0 + 6000);
  assert.equal(r2.backfill, true);
  assert.equal(r2.status, "live");
});

test("channel_ignored: opted out, polling stops", () => {
  const r = onResponse(createPoller("testchan", T0), 403, body([], "channel_ignored"), T0);
  assert.equal(r.status, "opted_out");
  assert.equal(planRequest(r.state, T0 + 60000), null);
});

test("errors back off 5, 10, 30, 60 s and go offline after 3", () => {
  let s = primed(T0);
  let now = T0;
  const waits: number[] = [];
  const statuses: string[] = [];
  for (let i = 0; i < 5; i++) {
    const r = i % 2 === 0 ? onError(s, "socket error", now) : onResponse(s, 503, "Service Unavailable", now);
    waits.push(r.state.nextAt - now);
    statuses.push(r.status);
    s = r.state;
    now = s.nextAt;
  }
  assert.deepEqual(waits, [5000, 10000, 30000, 60000, 60000]);
  assert.deepEqual(statuses, ["stale", "stale", "offline", "offline", "offline"]);
  assert.equal(s.lastError, "socket error");
});

test("429 counts as a failure", () => {
  const r = onResponse(primed(T0), 429, "", T0);
  assert.equal(r.status, "stale");
  assert.equal(r.state.failures, 1);
});

test("a 200 after errors resets to live", () => {
  let s = primed(T0);
  for (let i = 0; i < 4; i++) s = onError(s, "Inactivity timeout", T0).state;
  assert.equal(s.status, "offline");
  const r = onResponse(s, 200, body([line(T0 + 10)]), T0 + 1000);
  assert.equal(r.status, "live");
  assert.equal(r.state.failures, 0);
  assert.equal(r.state.nextAt, T0 + 6000);
});

test("garbage body is a failure", () => {
  const r = onResponse(primed(T0), 200, "<html>oops</html>", T0);
  assert.equal(r.status, "stale");
});

test("quiet after 60 s with no lines, live again on a line", () => {
  let s = primed(T0);
  let r = onResponse(s, 200, body([]), T0 + 30000);
  assert.equal(r.status, "live");
  r = onResponse(r.state, 200, body([]), T0 + 60000);
  assert.equal(r.status, "quiet");
  r = onResponse(r.state, 200, body([line(T0 + 61000)]), T0 + 65000);
  assert.equal(r.status, "live");
  s = r.state;
  assert.equal(s.lastLineAt, T0 + 65000);
});

test("a full reply flags a gap; a full backfill does not", () => {
  const full = Array.from({ length: LIMIT }, (_, i) => line(T0 + 100 + i));
  const r = onResponse(primed(T0), 200, body(full), T0 + 5000);
  assert.equal(r.gap, true);
  assert.equal(r.state.nextAt, T0 + 5000 + BUSY_INTERVAL_MS, "a full reply polls again sooner");
  const r2 = onResponse(primed(T0), 200, body(full.slice(0, LIMIT - 1)), T0 + 5000);
  assert.equal(r2.gap, false);
  assert.equal(r2.state.nextAt, T0 + 5000 + POLL_INTERVAL_MS);
  const firstFull = Array.from({ length: FIRST_LIMIT }, (_, i) => line(T0 - 100 + i));
  assert.equal(onResponse(createPoller("testchan", T0), 200, body(firstFull), T0).gap, false);
});

test("URL encodes the channel and carries limit and after", () => {
  const plan = planRequest(primed(T0 + 0.7), T0)!;
  assert.match(plan.url, /\/testchan\?limit=40&after=\d+&hide_moderated_messages=true$/);
  assert.equal(param(plan.url, "after"), String(Math.floor(T0 + 0.7)));
});
