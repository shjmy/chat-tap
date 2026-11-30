// Polling recent-messages.robotty.de as a pure state machine. No fetch and no timers here: the app's loop asks
// planRequest() when the next request is due, performs it (src/app/robotty.ts) and feeds the reply back through
// onResponse() or onError(). Every function returns a new state; nothing is mutated.
//
// Reply body: {"messages":["@tags :prefix CMD #chan :text", ...], "error": null | "...", "error_code": null | "..."}.
// Each line carries an `rm-received-ts=<ms>` tag that we use as the `after` cursor. With limit 40 the body is at most
// about 40 x 0.75 KB = 30 KB; JSON.parse of that fits the 192 KiB heap (the parsed strings are about the same size).

const BASE_URL = "https://recent-messages.robotty.de/api/v2/recent-messages/";

/** Normal gap between requests. robotty asks for no faster than 4 to 5 s. */
export const POLL_INTERVAL_MS = 5000;
/** After a full reply (some lines may have been skipped), ask again at robotty's fastest allowed pace. */
export const BUSY_INTERVAL_MS = 4000;
/** robotty checks a fresh join again after about 5 s. */
export const JOIN_RETRY_MS = 6000;
/** Lines asked for on the first request after launch (backfill for the running chat only). */
export const FIRST_LIMIT = 20;
/** Lines asked for on every later request. A reply with exactly this many may have skipped some. */
export const LIMIT = 40;
/** Waits after 1, 2, 3, 4+ consecutive failures. */
export const BACKOFF_MS: readonly number[] = [5000, 10000, 30000, 60000];
/** Consecutive failures before the status says offline. */
export const OFFLINE_AFTER = 3;
/** No lines for this long turns "live" into "quiet". */
export const QUIET_AFTER_MS = 60000;
/** How far back the first request reaches (robotty keeps 24 h at most). */
const FIRST_AFTER_WINDOW_MS = 24 * 60 * 60 * 1000;

/**
 * - starting: no reply yet.
 * - joining: robotty is joining the channel (`channel_not_joined`).
 * - live: replies are coming and a line arrived within the last minute.
 * - quiet: replies are coming but no line for a minute.
 * - stale: the last 1 or 2 requests failed; showing the last good data.
 * - offline: 3 or more failures in a row.
 * - opted_out: the channel blocked robotty (`channel_ignored`); polling stopped.
 * - no_channel: the channel setting is empty or invalid; nothing to poll.
 */
export type PollStatus = "starting" | "joining" | "live" | "quiet" | "stale" | "offline" | "opted_out" | "no_channel";

export interface PollerState {
  /** Normalised channel login, "" when none. */
  readonly channel: string;
  /** Highest rm-received-ts seen (ms); 0 before the first reply. Sent as `after`. */
  readonly cursor: number;
  /** True once the first (backfill) reply has been taken in. */
  readonly primed: boolean;
  /** When the next request is due (ms). */
  readonly nextAt: number;
  /** Consecutive failures. */
  readonly failures: number;
  readonly status: PollStatus;
  /** When the last new line arrived (ms), for live vs quiet. */
  readonly lastLineAt: number;
  /** Polling ended for good (opted out or no channel). */
  readonly stopped: boolean;
  /** Last error text, "" when the last request worked. */
  readonly lastError: string;
}

export interface PlannedRequest {
  readonly url: string;
  /** When to send it (ms). The caller waits until then. */
  readonly atMs: number;
}

export interface PollStep {
  readonly state: PollerState;
  readonly status: PollStatus;
  /** New raw IRC lines, oldest first. Empty on errors. */
  readonly lines: string[];
  /** True when `lines` are history from before launch: show them in the running chat, never celebrate them. */
  readonly backfill: boolean;
  /** True when the reply was full (`limit` lines), so lines between the cursor and the oldest one may be missing. */
  readonly gap: boolean;
}

/**
 * Turns what a person typed into a Twitch login: lower case, without "#", "@", "https://", "www." or "twitch.tv/",
 * and without anything after a "/" or "?". Returns "" unless the result is 1 to 25 of [a-z0-9_].
 */
export function normalizeChannel(input: string): string {
  let name = input.trim().toLowerCase();
  for (const prefix of ["https://", "http://"]) {
    if (name.startsWith(prefix)) name = name.slice(prefix.length);
  }
  for (const prefix of ["www.", "m.", "twitch.tv/"]) {
    if (name.startsWith(prefix)) name = name.slice(prefix.length);
  }
  while (name.startsWith("#") || name.startsWith("@")) name = name.slice(1);
  const cut = firstIndexOfAny(name, ["/", "?"]);
  if (cut >= 0) name = name.slice(0, cut);
  if (name.length === 0 || name.length > 25) return "";
  return /^[a-z0-9_]+$/.test(name) ? name : "";
}

/** A fresh poller. The first request is due straight away. */
export function createPoller(channel: string, now: number): PollerState {
  const normalized = normalizeChannel(channel);
  return {
    channel: normalized,
    cursor: 0,
    primed: false,
    nextAt: now,
    failures: 0,
    status: normalized === "" ? "no_channel" : "starting",
    lastLineAt: now,
    stopped: normalized === "",
    lastError: "",
  };
}

/** The next request and when it is due, or null when polling has stopped. */
export function planRequest(state: PollerState, now: number): PlannedRequest | null {
  if (state.stopped || state.channel === "") return null;
  const limit = state.primed ? LIMIT : FIRST_LIMIT;
  const after = state.primed ? state.cursor : Math.max(0, now - FIRST_AFTER_WINDOW_MS);
  const url =
    BASE_URL +
    encodeURIComponent(state.channel) +
    "?limit=" + limit +
    "&after=" + Math.floor(after) +
    "&hide_moderated_messages=true";
  return { url, atMs: state.nextAt };
}

/** Feed a reply (any HTTP status) with its body text. */
export function onResponse(state: PollerState, httpStatus: number, bodyText: string, now: number): PollStep {
  if (state.stopped) return step(state, [], false, false);

  // robotty reports join and opt-out through error_code, possibly with a non-200 status, so look first.
  const errorCode = readErrorCode(bodyText);
  if (errorCode === "channel_not_joined") {
    const next: PollerState = { ...state, status: "joining", nextAt: now + JOIN_RETRY_MS, failures: 0, lastError: "" };
    return step(next, [], false, false);
  }
  if (errorCode === "channel_ignored") {
    const next: PollerState = { ...state, status: "opted_out", stopped: true, lastError: "channel_ignored" };
    return step(next, [], false, false);
  }
  if (httpStatus !== 200) return fail(state, `HTTP ${httpStatus}`, now);
  if (errorCode !== null) return fail(state, errorCode, now);

  const messages = readMessages(bodyText);
  if (messages === null) return fail(state, "bad reply", now);

  // Keep only lines newer than the cursor (the server already filters on `after`; this guards against repeats),
  // and move the cursor to the newest rm-received-ts.
  const lines: string[] = [];
  let cursor = state.cursor;
  for (const line of messages) {
    const ts = receivedTs(line);
    if (ts !== null && state.primed && ts <= state.cursor) continue;
    if (ts !== null && ts > cursor) cursor = ts;
    lines.push(line);
  }

  const backfill = !state.primed;
  if (backfill && cursor === 0) cursor = now; // nothing in history: start from now
  const limit = state.primed ? LIMIT : FIRST_LIMIT;
  const gap = !backfill && messages.length >= limit;
  // The quiet clock starts when the backfill arrives, and restarts on every new line.
  const lastLineAt = backfill || lines.length > 0 ? now : state.lastLineAt;
  const status: PollStatus = now - lastLineAt >= QUIET_AFTER_MS ? "quiet" : "live";

  const next: PollerState = {
    ...state,
    cursor,
    primed: true,
    nextAt: now + (gap ? BUSY_INTERVAL_MS : POLL_INTERVAL_MS),
    failures: 0,
    status,
    lastLineAt,
    lastError: "",
  };
  return step(next, lines, backfill, gap);
}

/** Feed a network failure (the fetch or the body read rejected). */
export function onError(state: PollerState, message: string, now: number): PollStep {
  if (state.stopped) return step(state, [], false, false);
  return fail(state, message, now);
}

/** Wait after `failures` consecutive failures (1-based). */
export function backoffMs(failures: number): number {
  const index = Math.min(Math.max(failures, 1), BACKOFF_MS.length) - 1;
  return BACKOFF_MS[index];
}

// ---- helpers ----

function fail(state: PollerState, message: string, now: number): PollStep {
  const failures = state.failures + 1;
  const next: PollerState = {
    ...state,
    failures,
    nextAt: now + backoffMs(failures),
    status: failures >= OFFLINE_AFTER ? "offline" : "stale",
    lastError: message,
  };
  return step(next, [], false, false);
}

function step(state: PollerState, lines: string[], backfill: boolean, gap: boolean): PollStep {
  return { state, status: state.status, lines, backfill, gap };
}

/** The `error_code` string, or null when it is null or missing. Found with indexOf so a huge body is not parsed. */
function readErrorCode(body: string): string | null {
  const key = '"error_code":';
  const at = body.lastIndexOf(key);
  if (at < 0) return null;
  let i = at + key.length;
  while (body.charCodeAt(i) === 32) i++;
  if (body.charCodeAt(i) !== 34) return null; // not a string: null
  const end = body.indexOf('"', i + 1);
  return end < 0 ? null : body.slice(i + 1, end);
}

/** The `messages` array of strings, or null when the body is not the expected JSON. */
function readMessages(body: string): string[] | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return null;
  }
  const messages = (parsed as { messages?: unknown } | null)?.messages;
  if (!Array.isArray(messages)) return null;
  const lines: string[] = [];
  for (const m of messages) if (typeof m === "string") lines.push(m);
  return lines;
}

/** The `rm-received-ts` tag of a raw IRC line, or null. Tag order varies, so search the whole tag block. */
export function receivedTs(line: string): number | null {
  if (!line.startsWith("@")) return null;
  const tagsEnd = line.indexOf(" ");
  const tags = tagsEnd < 0 ? line : line.slice(0, tagsEnd);
  const key = "rm-received-ts=";
  let at = tags.indexOf(key);
  // Must start a tag: right after "@" or ";".
  while (at > 0 && tags[at - 1] !== "@" && tags[at - 1] !== ";") at = tags.indexOf(key, at + 1);
  if (at < 0) return null;
  const start = at + key.length;
  let end = tags.indexOf(";", start);
  if (end < 0) end = tags.length;
  const value = Number(tags.slice(start, end));
  return Number.isFinite(value) && value > 0 ? value : null;
}

function firstIndexOfAny(text: string, needles: readonly string[]): number {
  let best = -1;
  for (const needle of needles) {
    const at = text.indexOf(needle);
    if (at >= 0 && (best < 0 || at < best)) best = at;
  }
  return best;
}
