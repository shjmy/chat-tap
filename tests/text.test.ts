import { test } from "node:test";
import assert from "node:assert/strict";
import { asciiName, isPrintableAscii, sanitize, truncate, wrap } from "../src/core/text.ts";

test("asciiName falls back to the login for non-ASCII or empty display names", () => {
  assert.equal(asciiName("CoolCat", "coolcat"), "CoolCat");
  assert.equal(asciiName("Zoë", "zoe_plays"), "zoe_plays");
  assert.equal(asciiName("日本", "nihon"), "nihon");
  assert.equal(asciiName("", "someone"), "someone");
  assert.ok(isPrintableAscii("abc ~"));
  assert.ok(!isPrintableAscii("tab\there"));
});

test("sanitize: non-ASCII runs become one ?, emoji runs vanish", () => {
  assert.equal(sanitize("café time"), "caf? time");
  assert.equal(sanitize("日本語 is fun"), "? is fun");
  assert.equal(sanitize("nice 😀😀 one"), "nice one");
  assert.equal(sanitize("👍🏽"), ""); // thumbs up with skin tone
  assert.equal(sanitize("hi ❤️"), "hi"); // heart + variation selector
  assert.equal(sanitize("fam 👨‍👩‍👧"), "fam"); // ZWJ family
  assert.equal(sanitize("dup msg 󠀀"), "dup msg"); // chat clients' invisible suffix
});

test("sanitize: whitespace, controls and typographic punctuation", () => {
  assert.equal(sanitize("  a \t b\n\nc  "), "a b c");
  assert.equal(sanitize("\u0001ACTION waves\u0001"), "ACTION waves");
  assert.equal(sanitize("it’s “fine” — ok…"), "it's \"fine\" - ok...");
  assert.equal(sanitize("a b"), "a b");
  assert.equal(sanitize(""), "");
  assert.equal(sanitize("   "), "");
});

test("truncate", () => {
  assert.equal(truncate("short", 10), "short");
  assert.equal(truncate("exactly10!", 10), "exactly10!");
  assert.equal(truncate("much_too_long_name", 10), "much_too_~");
  assert.equal(truncate("ab", 1), "~");
  assert.equal(truncate("ab", 0), "");
});

test("wrap: words, hard breaks and the cut marker", () => {
  assert.deepEqual(wrap("the quick brown fox", 10, 3), ["the quick", "brown fox"]);
  assert.deepEqual(wrap("abcdefghijklmnop", 6, 4), ["abcdef", "ghijkl", "mnop"]);
  assert.deepEqual(wrap("one two three four five six", 9, 2), ["one two", "three~"]);
  assert.deepEqual(wrap("aaaaaaaaa bbbbbbbbb ccc", 9, 2), ["aaaaaaaaa", "bbbbbbbb~"]);
  assert.deepEqual(wrap("", 10, 2), []);
  assert.deepEqual(wrap("fits", 10, 1), ["fits"]);
  for (const line of wrap("lorem ipsum dolor sit amet consectetur adipiscing elit", 12, 3)) {
    assert.ok(line.length <= 12, line);
  }
});
