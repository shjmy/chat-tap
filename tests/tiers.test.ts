import { test } from "node:test";
import assert from "node:assert/strict";
import {
  MAX_HOLD_MS,
  TIER_STYLE,
  holdMs,
  tierColor,
  tierForBits,
  tierForGift,
  tierForRaid,
  tierForSub,
} from "../src/core/tiers.ts";

test("bits follow the gem thresholds", () => {
  assert.deepEqual([1, 99, 100, 999, 1000, 4999, 5000, 9999, 10000, 50000].map(tierForBits), [
    1, 1, 2, 2, 3, 3, 4, 4, 5, 5,
  ]);
});

test("gifts, subs and raids", () => {
  assert.deepEqual([1, 4, 5, 10, 19, 20, 50, 100].map(tierForGift), [1, 1, 2, 3, 3, 4, 5, 5]);
  assert.deepEqual(
    (["prime", "t1", "t2", "t3"] as const).map((p) => tierForSub(p)),
    [2, 2, 3, 4],
  );
  assert.deepEqual([3, 10, 50, 250, 1000].map(tierForRaid), [1, 2, 3, 4, 5]);
});

test("hold times and colours", () => {
  assert.deepEqual([1, 2, 3, 4, 5].map((t) => holdMs(t as 1)), [4000, 6000, 8000, 10000, 0]);
  assert.equal(MAX_HOLD_MS, 15000);
  assert.equal(TIER_STYLE.length, 6);
  for (const t of [1, 2, 3, 4, 5] as const) assert.match(tierColor(t), /^#[0-9A-F]{8}$/);
});
