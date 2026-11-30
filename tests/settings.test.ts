import { test } from "node:test";
import assert from "node:assert/strict";
import { parseSettings, parseWordList } from "../src/core/settings.ts";
import { DEFAULT_SETTINGS } from "../src/core/types.ts";

test("no answer gives the defaults", () => {
  assert.deepEqual(parseSettings(null), DEFAULT_SETTINGS);
});

test("fields are read and normalised", () => {
  const s = parseSettings({
    channel: " https://twitch.tv/Cozy_Streamer ",
    my_name: "@Cozy",
    names_on_front: false,
    source: "inbox",
    min_bits: 250.4,
    text_from: "mods",
    blocked_words: "Frak, darn,,frak",
    sound: false,
    first_on_front: false,
    faces: "me",
  });
  assert.equal(s.channel, "cozy_streamer");
  assert.equal(s.myName, "cozy");
  assert.equal(s.namesOnFront, false);
  assert.equal(s.source, "inbox");
  assert.equal(s.minBits, 250);
  assert.equal(s.textFrom, "mods");
  assert.deepEqual(s.blockedWords, ["frak", "darn"]);
  assert.equal(s.sound, false);
  assert.equal(s.firstOnFront, false);
  assert.equal(s.faces, "me");
});

test("wrong types and unknown options fall back", () => {
  const s = parseSettings({ source: "youtube", text_from: 3, min_bits: -5, sound: "yes", channel: "bad name!" });
  assert.equal(s.source, "twitch");
  assert.equal(s.faces, "camera");
  assert.equal(s.textFrom, "everyone");
  assert.equal(s.minBits, 1);
  assert.equal(s.sound, true);
  assert.equal(s.channel, "");
});

test("word list is capped", () => {
  const many = Array.from({ length: 30 }, (_, i) => `w${i}`).join(",");
  assert.equal(parseWordList(many).length, 16);
});
