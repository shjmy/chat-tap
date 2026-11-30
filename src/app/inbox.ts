// Reads the Streamer.bot / helper inbox: files that a feeder POSTs to the bar's storage API into this app's `in/`
// folder (/ext/apps_data/js_apps/<app-id>/in/ from outside, /ext/data/in from inside the app). One file per call:
// list the folder, read the oldest file, remove it, return its events. The app's loop calls pollInbox() every
// INBOX_POLL_MS; no timers here, and one call at a time.
//
// App access to /api/storage needs firmware 1.4.1 (API 27.15.0). Firmware 1.3.1 answers 403: the status then says
// "needs_firmware" and the reader stops. On 1.4.1 a refused path can hang fetch, so only these exact paths are used.

import { parseInboxFile } from "../core/inbox.ts";
import type { InboxEvent } from "../core/inbox.ts";

/** How often the app's loop should call pollInbox(). */
export const INBOX_POLL_MS = 2000;
/** Files larger than this are removed unread (a feeder writes one short line per file). */
export const MAX_FILE_BYTES = 8 * 1024;
/** A call pending for longer than this is reported as "stuck" by inboxStatus(). */
export const STUCK_AFTER_MS = 15000;

const API = `http://${__BUSY_ADDR__}/api/storage`;
const DIR = "/ext/data/in";

/**
 * - starting: nothing read yet.
 * - ok: the inbox answers (empty or not).
 * - needs_firmware: storage access refused (403); the bar needs firmware 1.4.1 or later. Polling stopped.
 * - error: the last call failed; it is tried again on the next poll.
 * - stuck: a call has been pending for STUCK_AFTER_MS.
 */
export type InboxStatus = "starting" | "ok" | "needs_firmware" | "error" | "stuck";

export interface InboxPoll {
  readonly status: InboxStatus;
  readonly events: InboxEvent[];
  /** Lines in the file that could not be read. */
  readonly skipped: number;
  /** Error text for status "error", else "". */
  readonly error: string;
}

/** The files waiting when the app started; their events are history (backfill), never celebrated. */
let startupFiles: string[] | null = null;
/** Recently handled files, so a file whose remove failed is not read twice. */
const handled: string[] = [];
let madeDir = false;
let stopped = false;
let lastStatus: InboxStatus = "starting";
let busySince = 0;

/** The reader's status now (reports "stuck" while a call hangs). */
export function inboxStatus(now: number = Date.now()): InboxStatus {
  if (busySince > 0 && now - busySince >= STUCK_AFTER_MS) return "stuck";
  return lastStatus;
}

/**
 * One inbox step: list, read the oldest file, remove it. Returns null while a call is pending or after the reader
 * stopped. Never rejects.
 */
export async function pollInbox(now: number = Date.now()): Promise<InboxPoll | null> {
  if (stopped || busySince > 0) return null;
  busySince = now;
  try {
    return await step(now);
  } catch (e) {
    return finish("error", [], 0, String((e as { message?: unknown } | null)?.message ?? e));
  } finally {
    busySince = 0;
  }
}

async function step(now: number): Promise<InboxPoll> {
  // The folder may not exist until the first feeder write; make it once so the list call has an exact path.
  if (!madeDir) {
    const res = await fetch(`${API}/mkdir?path=${DIR}`, { method: "POST" });
    if (res.status === 403) return refused();
    madeDir = true; // 200, or 400 when it already exists
  }

  const listRes = await fetch(`${API}/list?path=${DIR}`);
  if (listRes.status === 403) return refused();
  if (listRes.status === 400) return finish("ok", [], 0, ""); // folder missing: nothing waiting
  if (listRes.status !== 200) return finish("error", [], 0, `list HTTP ${listRes.status}`);
  const files = readFileList(await listRes.text());

  if (startupFiles === null) startupFiles = files.slice(0, 64).map((f) => f.name);
  const next = files.find((f) => !handled.includes(f.name)) ?? files.find((f) => handled.includes(f.name));
  if (next === undefined) return finish("ok", [], 0, "");

  const path = `${DIR}/${next.name}`;
  let events: InboxEvent[] = [];
  let skipped = 0;
  if (handled.includes(next.name)) {
    // Read before but its remove failed: only try the remove again.
  } else if (next.size > MAX_FILE_BYTES) {
    console.error(`chattap inbox: ${next.name} is ${next.size} bytes, removed unread`);
  } else {
    const readRes = await fetch(`${API}/read?path=${path}`);
    if (readRes.status === 403) return refused();
    if (readRes.status !== 200) return finish("error", [], 0, `read HTTP ${readRes.status}`);
    const backfill = startupFiles.includes(next.name);
    const parsed = parseInboxFile(await readRes.text(), now, backfill);
    events = parsed.events;
    skipped = parsed.skipped;
  }
  remember(next.name);

  const removeRes = await fetch(`${API}/remove?path=${path}`, { method: "DELETE" });
  if (removeRes.status === 403) return refused();
  if (removeRes.status === 200) forget(next.name);
  return finish("ok", events, skipped, removeRes.status === 200 ? "" : `remove HTTP ${removeRes.status}`);
}

interface ListedFile {
  readonly name: string;
  readonly size: number;
}

/**
 * Files in the list reply, oldest first. Feeders name files `<unix-ms>[_<n>].txt`, so sort by the leading number,
 * then by name. Only names of [A-Za-z0-9._-] are taken, so a path built from one stays exact.
 */
function readFileList(body: string): ListedFile[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return [];
  }
  const list = (parsed as { list?: unknown } | null)?.list;
  if (!Array.isArray(list)) return [];
  const files: ListedFile[] = [];
  for (const item of list) {
    const entry = item as { type?: unknown; name?: unknown; size?: unknown };
    if (entry.type !== "file" || typeof entry.name !== "string") continue;
    if (!/^[A-Za-z0-9._-]{1,64}$/.test(entry.name) || !entry.name.endsWith(".txt")) continue;
    files.push({ name: entry.name, size: typeof entry.size === "number" ? entry.size : 0 });
  }
  files.sort((a, b) => leadingNumber(a.name) - leadingNumber(b.name) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return files;
}

function leadingNumber(name: string): number {
  const match = /^\d+/.exec(name);
  return match === null ? Number.MAX_SAFE_INTEGER : Number(match[0]);
}

function remember(name: string): void {
  if (!handled.includes(name)) handled.push(name);
  if (handled.length > 16) handled.shift();
}

function forget(name: string): void {
  const at = handled.indexOf(name);
  if (at >= 0) handled.splice(at, 1);
}

function refused(): InboxPoll {
  stopped = true;
  console.error("chattap inbox: storage refused (403), needs firmware 1.4.1");
  return finish("needs_firmware", [], 0, "needs firmware 1.4.1");
}

function finish(status: InboxStatus, events: InboxEvent[], skipped: number, error: string): InboxPoll {
  lastStatus = status;
  return { status, events, skipped, error };
}
