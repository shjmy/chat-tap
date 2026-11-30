import { test } from "node:test";
import assert from "node:assert/strict";
import {
  escapeField,
  MAX_LINES_PER_FILE,
  MAX_TEXT_LENGTH,
  parseInboxFile,
  parseInboxLine,
  toChatEvent,
  unescapeField,
  isBackfillFile,
  isStaleFile,
  leadingNumber,
  readFileList,
  startupMarks,
  STARTUP_KEEP,
} from "../src/core/inbox.ts";

const NOW = 1_800_000_000_000;

test("cheer line becomes a Cheer with platform", () => {
  const e = parseInboxLine("v1|cheer|tw|c1|PixelFan|PixelFan|500||GG cheer500", NOW);
  assert.ok(e && e.kind === "cheer");
  assert.equal(e.bits, 500);
  assert.equal(e.id, "c1");
  assert.equal(e.at, NOW);
  assert.equal(e.platform, "twitch");
  assert.deepEqual(e.who, { login: "pixelfan", name: "PixelFan", color: null, badges: 0 });
  assert.equal(e.text, "GG cheer500");
  assert.equal(e.backfill, false);
  const shared = toChatEvent(e);
  assert.ok(shared && shared.kind === "cheer");
  assert.equal("platform" in shared, false);
});

test("sub, gift, raid fields", () => {
  const sub = parseInboxLine("v1|sub|tw||lunamoth|LunaMoth|14|tier 2|still here", NOW);
  assert.ok(sub && sub.kind === "sub");
  assert.equal(sub.plan, "t2");
  assert.equal(sub.months, 14);
  assert.equal(sub.id, `inbox-${NOW}-1`);
  const gift = parseInboxLine("v1|gift|tw|g1|ananonymousgifter|Anonymous|10|1000|", NOW);
  assert.ok(gift && gift.kind === "gift");
  assert.equal(gift.count, 10);
  assert.equal(gift.plan, "t1");
  assert.equal(gift.originId, null);
  const raid = parseInboxLine("v1|raid|tw||boxcat|BoxCat|250||", NOW);
  assert.ok(raid && raid.kind === "raid");
  assert.equal(raid.viewers, 250);
});

test("tip and superchat become InboxTip in cents", () => {
  const tip = parseInboxLine("v1|tip|other||kindperson|KindPerson|500|usd|Thanks!", NOW);
  assert.ok(tip && tip.kind === "tip");
  assert.equal(tip.cents, 500);
  assert.equal(tip.currency, "USD");
  assert.equal(tip.via, "tip");
  assert.equal(tip.platform, "other");
  assert.equal(toChatEvent(tip), null);
  const sc = parseInboxLine("v1|superchat|||YT Viewer|YT Viewer|1999|EUR|Hello", NOW);
  assert.ok(sc && sc.kind === "tip");
  assert.equal(sc.via, "superchat");
  assert.equal(sc.platform, "youtube");
  assert.equal(sc.who.login, "ytviewer");
  assert.equal(sc.who.name, "YT Viewer");
});

test("follow and member", () => {
  const f = parseInboxLine("v1|follow|tw||newbie42|Newbie42|||", NOW);
  assert.ok(f && f.kind === "follow");
  const m = parseInboxLine("v1|member|yt||ytmember|YT Member|3|Gold|", NOW);
  assert.ok(m && m.kind === "member");
  assert.equal(m.months, 3);
  assert.equal(m.level, "Gold");
  assert.equal(m.platform, "youtube");
});

test("non-ASCII display names fall back to the login", () => {
  const e = parseInboxLine("v1|chat|tw||zoe_x|Zoë|0||hi", NOW);
  assert.equal(e?.who.name, "zoe_x");
  const noLogin = parseInboxLine("v1|chat|yt|||名前|0||hi", NOW);
  assert.equal(noLogin?.who.login, "viewer");
  assert.equal(noLogin?.who.name, "viewer");
});

test("escapes round-trip", () => {
  const raw = "a|b\nc\\d\re";
  const escaped = escapeField(raw);
  assert.equal(escaped.includes("|"), false);
  assert.equal(escaped.includes("\n"), false);
  assert.equal(unescapeField(escaped), raw);
  const e = parseInboxLine(`v1|chat|tw||someone|Someone|0||${escapeField("one|two\nthree")}`, NOW);
  assert.equal(e?.kind === "chat" && e.text, "one|two three"); // newline becomes a space in text
  assert.equal(unescapeField("x\\qy\\"), "xqy\\");
});

test("a stray pipe in the text is kept", () => {
  const e = parseInboxLine("v1|chat|tw||someone|Someone|0||a | b", NOW);
  assert.equal(e?.kind === "chat" && e.text, "a | b");
});

test("bad lines are skipped and counted", () => {
  const text = [
    "# comment",
    "",
    "v1|cheer|tw||a|A|100||ok",
    "v2|cheer|tw||a|A|100||future version",
    "v1|dance|tw||a|A|0||unknown kind",
    "v1|cheer|tw||a|A|12abc||bad amount",
    "v1|cheer|tw||a|A|-5||negative",
    "v1|cheer|tw||a|A|0||zero bits",
    "v1|tip|tw||a|A|0|USD|zero tip",
    "v1|cheer|tw||a|A",
    "garbage",
    "v1|raid|tw||b|B|20||\r",
  ].join("\n");
  const r = parseInboxFile(text, NOW);
  assert.deepEqual(r.events.map((e) => e.kind), ["cheer", "raid"]);
  assert.equal(r.skipped, 8);
});

test("caps: lines per file, text length, line length, name length", () => {
  const many = Array.from({ length: MAX_LINES_PER_FILE + 10 }, (_, i) => `v1|chat|tw|id${i}|u|U|0||m${i}`).join("\n");
  const r = parseInboxFile(many, NOW);
  assert.equal(r.events.length, MAX_LINES_PER_FILE);
  assert.equal(r.skipped, 10);

  const long = parseInboxLine(`v1|chat|tw||u|U|0||${"x".repeat(1000)}`, NOW);
  assert.equal(long?.kind === "chat" && long.text.length, MAX_TEXT_LENGTH);
  assert.equal(parseInboxLine(`v1|chat|tw||u|U|0||${"x".repeat(3000)}`, NOW), null);

  const named = parseInboxLine(`v1|chat|tw||${"a".repeat(40)}|${"B".repeat(40)}|0||hi`, NOW);
  assert.equal(named?.who.login.length, 25);
  assert.equal(named?.who.name.length, 25);
  assert.equal(parseInboxLine(`v1|chat|tw|${"i".repeat(100)}|u|U|0||hi`, NOW)?.id.length, 64);
});

test("backfill flag and synthetic ids per line", () => {
  const r = parseInboxFile("v1|cheer|tw||a|A|1||\nv1|cheer|tw||b|B|2||\n", NOW, true);
  assert.equal(r.events.length, 2);
  assert.ok(r.events.every((e) => e.backfill));
  assert.notEqual(r.events[0].id, r.events[1].id);
});

// ---- the inbox folder ----

const listing = (names: string[]) => JSON.stringify({ list: names.map((name) => ({ type: "file", name, size: 40 })) });

test("file list: oldest first by leading number, odd names skipped", () => {
  const files = readFileList(listing(["1700000000100.txt", "1700000000002_2.txt", "../x.txt", "notes.md", "1700000000002_1.txt", "abc.txt"]));
  assert.deepEqual(
    files.map((f) => f.name),
    ["1700000000002_1.txt", "1700000000002_2.txt", "1700000000100.txt", "abc.txt"],
  );
  assert.deepEqual(readFileList("not json"), []);
  assert.equal(leadingNumber("abc.txt"), Number.MAX_SAFE_INTEGER);
});

test("startup: files waiting at launch are history, later ones are live", () => {
  const marks = startupMarks(readFileList(listing(["100.txt", "105.txt", "abc.txt"])));
  assert.equal(isBackfillFile("100.txt", marks), true);
  assert.equal(isBackfillFile("105.txt", marks), true);
  assert.equal(isBackfillFile("106.txt", marks), false);
  assert.equal(isBackfillFile("abc.txt", marks), false, "no number: treated as new");
  assert.equal(isStaleFile("100.txt", marks), false, "a short backlog is all read");
  const empty = startupMarks([]);
  assert.equal(isBackfillFile("1.txt", empty), false);
});

test("startup: a long backlog keeps only the newest files, and nothing after launch is old", () => {
  const names = Array.from({ length: 65 + STARTUP_KEEP }, (_, i) => `${1000 + i}.txt`);
  const marks = startupMarks(readFileList(listing(names)));
  const stale = names.filter((n) => isStaleFile(n, marks));
  assert.equal(stale.length, 65);
  assert.equal(stale[stale.length - 1], "1064.txt");
  // Every file waiting at launch is history, including number 65 and later (the old 64-name list missed them).
  assert.ok(names.every((n) => isBackfillFile(n, marks)));
  assert.equal(isStaleFile("5000.txt", marks), false);
  assert.equal(isBackfillFile("5000.txt", marks), false);
});
