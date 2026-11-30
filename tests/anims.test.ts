// The card animations in src/animations are made by tools/make-anims.py. These checks keep the files,
// the generator and the app's timing in step (colours, frame counts, section names).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { TIER_STYLE } from "../src/core/tiers.ts";
import { KIND_MAIN } from "../src/views/icons.ts";
import { FX_CHARGE, FX_CLOSE_MS, FX_FRAME_MS } from "../src/views/front.ts";

const NAMES = ["t2", "t3", "t4", "t5", "thanks", "first"];
const generator = readFileSync(new URL("../tools/make-anims.py", import.meta.url), "utf8");

/** Reads a flat Python dict literal such as `CHARGE = {"t2": 5, ...}` from the generator. */
function pyDict(name: string): Record<string, string> {
  const start = generator.indexOf(name + " = {");
  assert.ok(start >= 0, name);
  const body = generator.slice(start, generator.indexOf("}", start));
  const out: Record<string, string> = {};
  for (const m of body.matchAll(/"(\w+)":\s*"?([#\w]+)"?/g)) out[m[1]] = m[2];
  return out;
}

interface Anim {
  width: number;
  height: number;
  fps: number;
  frames: number;
  sections: Map<string, { first: number; last: number }>;
}

/** Reads the header and section table of a .anim file (layout in tools/make-anims.py). */
function readAnim(name: string): Anim {
  const b = readFileSync(new URL(`../src/animations/fx_${name}.anim`, import.meta.url));
  assert.equal(b.toString("latin1", 0, 8), "bicycle1");
  const sectionCount = b.readUInt32LE(26);
  const sections = new Map<string, { first: number; last: number }>();
  let at = 34;
  for (let i = 0; i < sectionCount; i++) {
    const first = b.readUInt32LE(at);
    const last = b.readUInt32LE(at + 4);
    const end = b.indexOf(0, at + 12);
    sections.set(b.toString("latin1", at + 12, end), { first, last });
    at = end + 1;
  }
  return { width: b[9], height: b[10], fps: b[16], frames: b.readUInt32LE(30), sections };
}

test("animation colours match the app's tier and card colours", () => {
  const palettes = pyDict("PALETTES");
  for (const tier of [2, 3, 4, 5]) assert.equal(palettes["t" + tier] + "FF", TIER_STYLE[tier].color.toUpperCase(), "t" + tier);
  assert.equal(palettes.thanks, KIND_MAIN.thanks);
  assert.equal(palettes.first, KIND_MAIN.first);
});

test("the app's build-up timing matches the generator", () => {
  const charge = pyDict("CHARGE");
  for (const name of NAMES) assert.equal(Number(charge[name]), FX_CHARGE[name], name);
});

test("each animation file is 72x16 at 25 fps with enter, idle and close", () => {
  const open = Number(/OPEN_FRAMES = (\d+)/.exec(generator)?.[1]);
  for (const name of NAMES) {
    const a = readAnim(name);
    assert.equal(a.width, 72);
    assert.equal(a.height, 16);
    assert.equal(1000 / a.fps, FX_FRAME_MS);
    const enter = a.sections.get("enter");
    const idle = a.sections.get("idle");
    const close = a.sections.get("close");
    assert.ok(enter && idle && close, name);
    assert.equal(enter.first, 0);
    assert.equal(enter.last + 1, FX_CHARGE[name] + open, name);
    assert.equal(idle.first, enter.last + 1);
    assert.equal(close.first, idle.last + 1);
    assert.equal((close.last - close.first + 1) * FX_FRAME_MS, FX_CLOSE_MS, name);
    assert.equal(close.last + 1, a.frames);
  }
});
