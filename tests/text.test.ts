import { test } from "node:test";
import assert from "node:assert/strict";
import { asciiName, isPrintableAscii, sanitize, truncate } from "../src/core/text.ts";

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

