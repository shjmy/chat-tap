import { test } from "node:test";
import assert from "node:assert/strict";
import { BLOCKED_NAME_FALLBACK, WordFilter } from "../src/core/filter.ts";

// Built-in words are tested through obfuscated spellings built at run time, so this file stays clean.
const rot = (s: string): string =>
  s.replace(/[a-z]/g, (c) => String.fromCharCode(((c.charCodeAt(0) - 97 + 13) % 26) + 97));
const SLUR = rot("snttbg"); // a built-in entry

test("blocks built-in words, plurals and leet or look-alike spellings", () => {
  const f = new WordFilter();
  assert.ok(f.isBlocked(`you ${SLUR}`));
  assert.ok(f.isBlocked(`${SLUR.toUpperCase()}S everywhere`));
  const leet = SLUR.replace("a", "4").replace("o", "0").replace("t", "7");
  assert.ok(f.isBlocked(`lol ${leet}`), leet);
  const stretched = SLUR.replace("a", "aaa");
  assert.ok(f.isBlocked(stretched), stretched);
  const cyrillic = SLUR.replace("o", "о").replace("a", "а");
  assert.ok(f.isBlocked(cyrillic));
  assert.ok(f.isBlocked(`${SLUR}!!!`));
});

test("no false positives on ordinary words", () => {
  const f = new WordFilter(["ass"]);
  for (const text of [
    "class assume Scunthorpe",
    "spicy spices spiced",
    "i was sniggering",
    "Niger and Nigeria",
    "a fagot of sticks",
    "1000 bits gg",
    "@someone hello!",
    "passing the assessment",
  ]) {
    assert.ok(!f.isBlocked(text), text);
  }
});

test("user words: folded, repeats, phrases", () => {
  const f = new WordFilter(["Spoiler", "b4d guy"]);
  assert.ok(f.isBlocked("no SP0ILERS please"));
  assert.ok(f.isBlocked("spoiiiler"));
  assert.ok(f.isBlocked("the bad guy wins"));
  assert.ok(!f.isBlocked("the bad day"));
  assert.ok(!f.isBlocked("spoil it"));
});

test("mask replaces blocked words only", () => {
  const f = new WordFilter(["frak"]);
  assert.equal(f.mask("this frakking boss, frak!"), "this frakking boss, ***!");
  assert.equal(f.mask("frak frak"), "*** ***");
  assert.equal(f.mask("all clean"), "all clean");
  const g = new WordFilter(["frakking"]);
  assert.equal(g.mask("this frakking boss"), "this *** boss");
});

test("names: whole tokens and long built-in words inside a name", () => {
  const f = new WordFilter(["meanie"]);
  assert.ok(f.isBlockedName(`xX${SLUR}Xx`));
  assert.ok(f.isBlockedName("the_meanie"));
  assert.equal(f.safeName(`${SLUR}_99`), BLOCKED_NAME_FALLBACK);
  assert.equal(f.safeName("SpicyGamer"), "SpicyGamer");
  assert.equal(f.safeName("ClassAct"), "ClassAct");
});
