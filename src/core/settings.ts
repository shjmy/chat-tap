// Turns the BUSY Bar's settings answer (field id -> value, see src/appmeta/settings.json) into the
// app's Settings. Pure. Anything missing or of the wrong type falls back to the default.

import { normalizeChannel } from "./poller.ts";
import { DEFAULT_SETTINGS, type Animations, type Faces, type Settings, type Source, type TextFrom } from "./types.ts";

const SOURCES: readonly Source[] = ["twitch", "inbox", "demo"];
const TEXT_FROM: readonly TextFrom[] = ["everyone", "subs", "mods"];
const FACES: readonly Faces[] = ["camera", "me"];
const ANIMATIONS: readonly Animations[] = ["hype", "still"];

function bool(v: unknown, fallback: boolean): boolean {
  return typeof v === "boolean" ? v : fallback;
}

function str(v: unknown): string {
  return typeof v === "string" ? v.trim() : "";
}

function oneOf<T extends string>(v: unknown, options: readonly T[], fallback: T): T {
  return typeof v === "string" && (options as readonly string[]).indexOf(v) >= 0 ? (v as T) : fallback;
}

/** "frak, darn ,, Heck" -> ["frak", "darn", "heck"]. At most 16 words of up to 24 letters. */
export function parseWordList(text: string): string[] {
  const words: string[] = [];
  for (const part of text.split(",")) {
    const w = part.trim().toLowerCase();
    if (w !== "" && w.length <= 24 && words.indexOf(w) < 0) words.push(w);
    if (words.length >= 16) break;
  }
  return words;
}

export function parseSettings(values: Record<string, unknown> | null): Settings {
  if (values === null) return DEFAULT_SETTINGS;
  const d = DEFAULT_SETTINGS;
  const bits = typeof values.min_bits === "number" && isFinite(values.min_bits) ? Math.round(values.min_bits) : d.minBits;
  return {
    channel: normalizeChannel(str(values.channel)),
    myName: normalizeChannel(str(values.my_name)),
    namesOnFront: bool(values.names_on_front, d.namesOnFront),
    source: oneOf(values.source, SOURCES, d.source),
    minBits: Math.min(10000, Math.max(1, bits)),
    textFrom: oneOf(values.text_from, TEXT_FROM, d.textFrom),
    blockedWords: parseWordList(str(values.blocked_words)),
    sound: bool(values.sound, d.sound),
    firstOnFront: bool(values.first_on_front, d.firstOnFront),
    faces: oneOf(values.faces, FACES, d.faces),
    animations: oneOf(values.animations, ANIMATIONS, d.animations),
  };
}
