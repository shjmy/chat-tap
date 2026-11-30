// Tests for the pure views (src/views): stable ids, bounds, XPM validity, rain bounds, layouts, privacy.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { CardKind, ChatMessage, Cheer, FrontCard, NeedItem, Tier, Who } from "../src/core/types.ts";
import { BACK_H, BACK_USABLE_W, FRONT_H, FRONT_W, diffScene, fit, rect, text, textWidth, wrap, type AnimEl, type El } from "../src/views/el.ts";
import { exitMs, FX_CLOSE_MS, frontScene, fxName, WIPE_MS, type FrontView } from "../src/views/front.ts";
import { addDrop, createRain, MAX_FALLING, rainXpm, RAIN_H, RAIN_W, stepRain } from "../src/views/rain.ts";
import { backScene, chatRow, queueRow, tickerOf, type BackView, type ChatRow, type QueueRow } from "../src/views/back.ts";
import { iconXpm, tierShade } from "../src/views/icons.ts";

// ---- helpers ----

/** Parse XPM2 text and check it: header, colour count, row count and lengths, letters defined. */
function checkXpm(data: string): { w: number; h: number; colors: number } {
  const lines = data.split("\n");
  assert.equal(lines[0], "! XPM2");
  const [w, h, n, cpp] = lines[1].split(" ").map(Number);
  assert.equal(cpp, 1, "one char per pixel");
  assert.ok(n >= 1 && n <= 32, `colours ${n} within 1..32`);
  const letters = new Set<string>();
  for (let i = 0; i < n; i++) {
    const m = /^(.) c (none|#[0-9A-Fa-f]{6})$/.exec(lines[2 + i]);
    assert.ok(m, `colour line "${lines[2 + i]}"`);
    letters.add(m[1]);
  }
  const rows = lines.slice(2 + n);
  assert.equal(rows.length, h, "row count");
  for (const row of rows) {
    assert.equal(row.length, w, "row length");
    for (const ch of row) assert.ok(letters.has(ch), `letter ${ch} defined`);
  }
  return { w, h, colors: n };
}

function checkElements(els: readonly El[], display: "front" | "back"): void {
  const ids = new Set<string>();
  const maxW = display === "front" ? FRONT_W : BACK_USABLE_W;
  const maxH = display === "front" ? FRONT_H : BACK_H;
  for (const el of els) {
    assert.ok(!ids.has(el.id), `duplicate id ${el.id}`);
    ids.add(el.id);
    assert.equal(typeof el.z_index, "number", `${el.id} z_index`);
    assert.ok(el.align !== undefined, `${el.id} align`);
    assert.equal(el.display, display, `${el.id} display`);
    assert.ok(el.x >= 0 && el.x <= maxW, `${el.id} x ${el.x}`);
    assert.ok(el.y >= -2 && el.y <= maxH, `${el.id} y ${el.y}`);
    if (el.type === "xpmbitmap") {
      const { w, h } = checkXpm(el.data);
      // The front icon may bounce up to 2 px below the edge for a frame; the firmware clips it.
      const bounce = el.id === "f.icon" ? 2 : 0;
      assert.ok(el.x + w <= maxW && el.y + h <= maxH + bounce, `${el.id} bitmap inside`);
    }
    if (el.type === "rectangle") {
      assert.ok(el.width >= 1 && el.height >= 1, `${el.id} size`);
      assert.ok(el.x + el.width <= maxW && el.y + el.height <= maxH, `${el.id} rect inside`);
    }
    if (el.type === "text") {
      assert.match(el.text, /^[\x20-\x7e]*$/, `${el.id} printable ASCII`);
      const w = el.width ?? textWidth(el.text, el.font) - 1;
      const left = el.align === "top_right" ? el.x - w : el.align === "top_mid" ? el.x - w / 2 : el.x;
      assert.ok(left >= 0 && left + w <= maxW, `${el.id} "${el.text}" fits (${left}..${left + w})`);
    }
  }
}

function card(kind: CardKind, name: string, amount: number, tier: Tier): FrontCard {
  return { id: `${kind}-${name}-${amount}`, kind, name, amount, tier, holdMs: 0, at: 0 };
}

function frontView(c: FrontCard | null, age: number, waiting = 0): FrontView {
  return { card: c, cardAgeMs: age, waiting, rain: createRain(3), mode: "live", chatActive: true, channel: "test_channel", hasChat: true };
}

const who = (name: string): Who => ({ login: name.toLowerCase(), name, color: "#33AAFF", badges: 0 });

// ---- el ----

test("text and rect builders always carry id, x, y, align, z_index and display", () => {
  const t = text("a", 1, 2, "HI");
  assert.deepEqual([t.id, t.x, t.y, t.align, t.z_index, t.display], ["a", 1, 2, "top_left", 1, "front"]);
  const r = rect("b", 0, 0, 3, 4, { display: "back" });
  assert.deepEqual([r.align, r.z_index, r.display, r.fill_colors[0]], ["top_left", 1, "back", "#FFFFFFFF"]);
});

test("wrap keeps lines inside the width and ends cut text with ..", () => {
  const s = "the quick brown fox jumps over the lazy dog again and again until the line runs out";
  const lines = wrap(s, 60, "small", 3);
  assert.equal(lines.length, 3);
  for (const l of lines) assert.ok(textWidth(l, "small") - 1 <= 60, l);
  assert.ok(lines[2].endsWith(".."));
  assert.deepEqual(wrap("short", 60, "small", 3), ["short"]);
  // A word longer than a line is broken.
  const long = wrap("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", 40, "small", 4);
  assert.ok(long.length > 1);
  for (const l of long) assert.ok(textWidth(l, "small") - 1 <= 40);
  // A hanging indent narrows the first line.
  const hang = wrap("one two three four five six", 60, "small", 4, 20);
  assert.ok(textWidth(hang[0], "small") - 1 <= 20);
});

test("fit cuts with a dot", () => {
  assert.equal(fit("abc", 100, "small"), "abc");
  const cut = fit("a long long long name", 30, "small");
  assert.ok(cut.endsWith("."));
  assert.ok(textWidth(cut, "small") - 1 <= 30);
});

test("diffScene sends changed elements and clears dropped ids", () => {
  const a = [text("x", 0, 0, "A"), text("y", 0, 0, "B")];
  const b = [text("x", 0, 0, "A"), text("z", 0, 0, "C")];
  const d = diffScene(a, b);
  assert.deepEqual(d.draw.map((e) => e.id), ["z"]);
  assert.deepEqual(d.clear, ["y"]);
  assert.deepEqual(diffScene(b, b), { draw: [], clear: [] });
});

// ---- icons ----

test("icons are valid 16x16 XPM for every kind", () => {
  const kinds: Array<CardKind | "logo"> = ["cheer", "sub", "gift", "raid", "first", "thanks", "mod", "focus", "logo"];
  for (const k of kinds) {
    const { w, h } = checkXpm(iconXpm(k, tierShade(3)));
    assert.deepEqual([w, h], [16, 16]);
  }
});

// ---- rain ----

test("rain stays bounded under a flood of drops and its XPM stays valid", () => {
  const r = createRain(42);
  for (let i = 0; i < 5000; i++) {
    addDrop(r, i % 3 === 0 ? null : "#FF8800", i % 17 === 0);
    stepRain(r, 50);
    assert.ok(r.falling.length <= MAX_FALLING);
  }
  assert.ok(r.count <= RAIN_W * RAIN_H + MAX_FALLING);
  let settled = 0;
  for (let x = 0; x < RAIN_W; x++) {
    assert.ok(r.height[x] <= RAIN_H);
    settled += r.height[x];
  }
  assert.equal(settled + r.falling.length, r.count);
  const { w, h, colors } = checkXpm(rainXpm(r, [{ x: 70, y: 0, color: "#3CC878" }]));
  assert.deepEqual([w, h], [RAIN_W, RAIN_H]);
  assert.ok(colors <= 32);
});

test("rain grains fall, pile at the bottom and sink away when chat stops", () => {
  const r = createRain(5);
  for (let i = 0; i < 30; i++) addDrop(r, "#22CC66");
  stepRain(r, 3000);
  assert.equal(r.falling.length, 0, "all landed");
  let bottom = 0;
  for (let x = 0; x < RAIN_W; x++) if (r.height[x] > 0) bottom++;
  assert.ok(bottom > 0, "grains on the floor");
  for (let i = 0; i < 400; i++) stepRain(r, 1000);
  assert.equal(r.count, 0, "pile dissolved");
});

test("rain is deterministic for a seed", () => {
  const make = () => {
    const r = createRain(9);
    for (let i = 0; i < 50; i++) {
      addDrop(r, "#AA44FF", i % 5 === 0);
      stepRain(r, 200);
    }
    return rainXpm(r);
  };
  assert.equal(make(), make());
});

// ---- front ----

const KINDS: CardKind[] = ["cheer", "sub", "gift", "raid", "first", "thanks", "mod", "focus"];

test("every card kind and tier fits the front, with valid elements, at every stage", () => {
  for (const kind of KINDS) {
    for (const tier of [1, 2, 3, 4, 5] as Tier[]) {
      for (const name of ["Kai", "PixelPanda", "AVeryLongTwitchName_99", ""]) {
        for (const age of [0, WIPE_MS / 2, WIPE_MS + 10, 2000, 60000]) {
          const els = frontScene(frontView(card(kind, name, kind === "thanks" ? 1 : 1234, tier), age, 3), age).elements;
          checkElements(els, "front");
        }
      }
    }
  }
});

test("front ids are stable across frames of the same card", () => {
  const c = card("cheer", "PixelPanda", 5000, 4);
  const ids = (age: number) => frontScene(frontView(c, age), age).elements.map((e) => e.id).sort().join(",");
  // After the entrance and the name beat (about 2 s for tier 4 in the default style).
  assert.equal(ids(3000), ids(5000));
  assert.equal(ids(3000), ids(3125));
  // A tier-1 card has no animation file: its entrance adds only the cover and edge slots.
  const plain = card("cheer", "PixelPanda", 50, 1);
  const entering = frontScene(frontView(plain, 100), 100).elements.map((e) => e.id);
  assert.ok(entering.includes("f.cover"));
  assert.ok(!frontScene(frontView(plain, 3000), 3000).elements.some((e) => e.id === "f.cover"));
});

test("hype: a coloured card plays its animation file, enter then idle then close", () => {
  const c = card("cheer", "PixelPanda", 5000, 4);
  const fx = (v: FrontView, age: number) => frontScene(v, age).elements.find((e) => e.id === "f.fx." + c.id) as AnimEl | undefined;
  const enter = fx(frontView(c, 0), 0);
  assert.ok(enter);
  assert.equal(enter.path, "animations/fx_t4.anim");
  assert.equal(enter.section, "enter");
  assert.equal(enter.loop, false);
  const idle = fx(frontView(c, 3000), 3000);
  assert.equal(idle?.section, "idle");
  assert.equal(idle?.loop, true);
  assert.equal(idle?.await_previous_end, true);
  const close = fx({ ...frontView(c, 9000), exitAgeMs: 100 }, 9000);
  assert.equal(close?.section, "close");
  // The file draws the covers, so the JS ones are gone, and it sits above the text.
  assert.ok(!frontScene(frontView(c, 100), 100).elements.some((e) => e.id === "f.cover"));
  assert.ok(enter.z_index > Math.max(...frontScene(frontView(c, 3000), 3000).elements.filter((e) => e.type !== "animation").map((e) => e.z_index)));
  assert.equal(exitMs("hype", c), FX_CLOSE_MS);
});

test("hype: which cards have a file", () => {
  assert.equal(fxName(card("cheer", "A", 50, 1)), null);
  assert.equal(fxName(card("sub", "A", 1, 2)), "t2");
  assert.equal(fxName(card("raid", "A", 900, 5)), "t5");
  assert.equal(fxName(card("thanks", "A", 0, 1)), "thanks");
  assert.equal(fxName(card("first", "A", 0, 1)), "first");
  assert.equal(fxName(card("mod", "A", 0, 3)), null);
});

test("still: no animation files", () => {
  const c = card("cheer", "PixelPanda", 5000, 4);
  const els = frontScene({ ...frontView(c, 0), style: "still" }, 0).elements;
  assert.ok(!els.some((e) => e.type === "animation"));
  assert.equal(exitMs("still", c), 0);
});

test("an id never changes type", () => {
  const types = new Map<string, string>();
  const scenes: El[][] = [];
  for (const kind of KINDS) for (const age of [0, 200, 400, 3000]) scenes.push(frontScene(frontView(card(kind, "Name", 20, 5), age, 2), age).elements);
  const idle = frontView(null, 0);
  scenes.push(frontScene(idle, 0).elements);
  scenes.push(frontScene({ ...idle, hasChat: false }, 0).elements);
  scenes.push(frontScene({ ...idle, mode: "demo" }, 0).elements);
  for (const els of scenes) {
    for (const el of els) {
      const known = types.get(el.id);
      if (known !== undefined) assert.equal(el.type, known, el.id);
      types.set(el.id, el.type);
    }
  }
});

test("names off: icon and amount only, centred", () => {
  const els = frontScene(frontView(card("cheer", "", 1000, 3), 3000), 3000).elements;
  assert.ok(!els.some((e) => e.id === "f.l1"), "no name row");
  const icon = els.find((e) => e.id === "f.icon");
  assert.ok(icon !== undefined && icon.x > 0, "icon moved in to centre the group");
  const big = els.find((e) => e.id === "f.big");
  assert.ok(big !== undefined && big.type === "text" && big.text === "1,000");
});

test("front cards never contain anything but the name and our own words", () => {
  const els = frontScene(frontView(card("cheer", "PixelPanda", 100, 2), 3000), 3000).elements;
  const texts = els.filter((e) => e.type === "text").map((e) => (e.type === "text" ? e.text : ""));
  assert.deepEqual(texts.sort(), [" BITS", "100", "PIXELPANDA"]);
});

test("gift counts roll up like an odometer, then hold", () => {
  const c = card("gift", "Gifter", 50, 5);
  const at = (age: number) => {
    const big = frontScene(frontView(c, age), age).elements.find((e) => e.id === "f.big");
    return big !== undefined && big.type === "text" ? big.text : "";
  };
  assert.notEqual(at(WIPE_MS + 100), "x50");
  assert.equal(at(5000), "x50");
});

test("idle: splash before any chat, the rain field after, DEMO marker in demo", () => {
  const v = frontView(null, 0);
  const splash = frontScene({ ...v, hasChat: false }, 0).elements;
  assert.ok(splash.some((e) => e.type === "text" && e.text === "CHAT TAP"));
  const rain = frontScene(v, 0).elements;
  assert.deepEqual(rain.map((e) => e.id), ["f.bg"]);
  const demo = frontScene({ ...v, mode: "demo" }, 0).elements;
  assert.ok(demo.some((e) => e.type === "text" && e.text === "DEMO"));
});

// ---- back ----

const QUEUE: QueueRow[] = [
  { id: "1", reason: "paid", tag: "$500", name: "PixelPanda", text: "secret paid words that are long enough to wrap onto a few lines of the back", viewerText: true, held: false },
  { id: "2", reason: "mention", tag: "@", name: "Kai", text: "secret mention", viewerText: true, held: false },
  { id: "3", reason: "first", tag: "NEW", name: "Bo", text: "secret hello", viewerText: true, held: false },
  { id: "4", reason: "paid", tag: "$x5", name: "Gifter", text: "Gifted 5 subs", viewerText: false, held: false },
];
const CHAT: ChatRow[] = [
  { id: "a", name: "Kai", text: "secret chat line one", paid: false, tag: "", viewerText: true, held: false },
  { id: "b", name: "PixelPanda", text: "secret paid chat", paid: true, tag: "$500", viewerText: true, held: false },
  { id: "c", name: "Bo", text: "secret later", paid: false, tag: "", viewerText: true, held: true },
];

function backView(over: Partial<BackView> = {}): BackView {
  return {
    status: { channel: "test_channel", conn: "live", waiting: 4, focus: false, privacy: false },
    page: "queue",
    queue: QUEUE,
    selected: 0,
    chat: CHAT,
    chatOffset: 0,
    newCount: 0,
    paused: false,
    chatPerMinute: 12,
    ...over,
  };
}

const allText = (els: readonly El[]) => els.map((e) => (e.type === "text" ? e.text : "")).join(" | ");

test("back pages fit the usable 148x80 and use display back", () => {
  const views = [
    backView(),
    backView({ selected: 3 }),
    backView({ page: "chat" }),
    backView({ page: "chat", paused: true, newCount: 12, chatOffset: 1 }),
    backView({ queue: [] }),
    backView({ status: { channel: "a_really_long_channel_name_here", conn: "joining", waiting: 30, focus: true, privacy: true } }),
    backView({ status: { channel: "", conn: "demo", waiting: 0, focus: false, privacy: false } }),
  ];
  for (const v of views) checkElements(backScene(v, 0).elements, "back");
});

test("back ids are stable for the same view", () => {
  const ids = (v: BackView) => backScene(v, 0).elements.map((e) => e.id).join(",");
  assert.equal(ids(backView()), ids(backView()));
  assert.equal(ids(backView({ page: "chat" })), ids(backView({ page: "chat" })));
});

test("the queue page shows the selected item, the next ones and the hint", () => {
  const s = allText(backScene(backView(), 0).elements);
  assert.match(s, /PixelPanda/);
  assert.match(s, /secret paid words/);
  assert.match(s, /\$500/);
  assert.match(s, /Kai: secret mention/);
  assert.match(s, /OK = done/);
  assert.match(s, /1\/4/);
  assert.match(allText(backScene(backView({ queue: [] }), 0).elements), /All caught up/);
});

test("privacy replaces every viewer text with (hidden), on both pages", () => {
  const privacy = { channel: "test_channel", conn: "live" as const, waiting: 4, focus: false, privacy: true };
  for (const page of ["queue", "chat"] as const) {
    for (let selected = 0; selected < QUEUE.length; selected++) {
      const s = allText(backScene(backView({ status: privacy, page, selected }), 0).elements);
      assert.doesNotMatch(s, /secret/, `${page} ${selected}`);
      if (page === "chat" || selected < 2) assert.match(s, /\(hidden\)/);
    }
  }
  // Our own descriptions are not viewer text and stay.
  assert.match(allText(backScene(backView({ status: privacy, selected: 3 }), 0).elements), /Gifted 5 subs/);
  // The marker shows in the strip.
  assert.match(allText(backScene(backView({ status: privacy }), 0).elements), /PRIVATE/);
});

test("held-back text is not shown yet", () => {
  const s = allText(backScene(backView({ page: "chat" }), 0).elements);
  assert.doesNotMatch(s, /secret later/);
});

test("chat page: paid lines are inverted, PAUSED +N when scrolled", () => {
  const els = backScene(backView({ page: "chat", paused: true, newCount: 12 }), 0).elements;
  assert.ok(els.some((e) => e.type === "rectangle" && e.id.endsWith(".box") && e.id.startsWith("b.c")), "inverted box");
  assert.match(allText(els), /PAUSED \+12/);
});

test("adapters build rows from the shared types", () => {
  const msg: ChatMessage = { kind: "chat", id: "m1", at: 0, who: who("Kai"), text: "hello @me", first: false, highlighted: false, backfill: false };
  const cheer: Cheer = { kind: "cheer", id: "c1", at: 0, who: who("PixelPanda"), bits: 1500, text: "", backfill: false };
  const clean = (raw: string) => raw.toUpperCase();
  const mention: NeedItem = { id: "m1", reason: "mention", event: msg, since: 0 };
  const paid: NeedItem = { id: "c1", reason: "paid", event: cheer, since: 0 };
  const r1 = queueRow(mention, clean, 1000, 2000);
  assert.deepEqual([r1.tag, r1.name, r1.text, r1.viewerText, r1.held], ["@", "Kai", "HELLO @ME", true, true]);
  const r2 = queueRow(paid, clean, 3000, 2000);
  assert.deepEqual([r2.tag, r2.text, r2.viewerText, r2.held], ["$1.5K", "Cheered 1,500 bits", false, false]);
  const c = chatRow(cheer, clean, 0);
  assert.deepEqual([c.paid, c.tag, c.viewerText], [true, "$1.5K", false]);
});

// ---- facing me: the front ticker ----

test("facing me: the front shows the queue item's tag, name and text, with a +N count", () => {
  const msg: ChatMessage = { kind: "chat", id: "m9", at: 0, who: who("MossyKnight"), text: "hey @me nice keyboard", first: false, highlighted: false, backfill: false };
  const item: NeedItem = { id: "m9", reason: "mention", event: msg, since: 0 };
  const ticker = tickerOf(item, queueRow(item, (raw) => raw, 0), 2, false);
  assert.equal(ticker.tag, "YOU");
  assert.equal(ticker.icon, "logo");
  const els = frontScene({ ...frontView(null, 0), ticker }, 0).elements;
  checkElements(els, "front");
  const all = allText(els);
  assert.ok(all.includes("YOU") && all.includes("+2"), all);
  assert.ok(all.includes("hey @me nice keyboard"), all);
  // Only the message scrolls; the name is cut to fit instead.
  const name = els.find((e) => e.id === "f.l1");
  assert.ok(name && name.type === "text" && name.width === undefined);
});

test("facing me: paid tags are short, private mode and hold-back hide the text, a card still wins", () => {
  const cheer: Cheer = { kind: "cheer", id: "c9", at: 0, who: who("PixelPanda"), bits: 1500, text: "great run", backfill: false };
  const item: NeedItem = { id: "c9", reason: "paid", event: cheer, since: 0 };
  const row = queueRow(item, (raw) => raw, 0);
  const open = tickerOf(item, row, 0, false);
  assert.deepEqual([open.tag, open.icon, open.text], ["1.5K", "cheer", "great run"]);
  assert.equal(tickerOf(item, row, 0, true).text, "(hidden)");
  assert.equal(tickerOf(item, queueRow(item, (raw) => raw, 0, 5000), 0, false).text, "...");
  const withCard = frontScene({ ...frontView(card("cheer", "PixelPanda", 1500, 3), 2000), ticker: open }, 2000).elements;
  assert.ok(!allText(withCard).includes("great run"));
});
