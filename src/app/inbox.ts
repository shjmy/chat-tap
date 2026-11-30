// Reads the Streamer.bot / helper inbox: files that a feeder POSTs to the bar's storage API into this app's `in/`
// folder (/ext/apps_data/js_apps/<app-id>/in/ from outside, /ext/data/in from inside the app). Each call lists the
// folder, reads and removes the oldest few files, and returns their events. The app's loop calls pollInbox() every
// INBOX_POLL_MS; no timers here, and one call at a time.
//
// App access to /api/storage needs firmware 1.4.1 (API 27.15.0). Firmware 1.3.1 answers 403: the status then says
// "needs_firmware" and the reader stops. On 1.4.1 a refused path can hang fetch, so only these exact paths are used.

import { isBackfillFile, isStaleFile, parseInboxFile, readFileList, startupMarks } from "../core/inbox.ts";
import type { InboxEvent, StartupMarks } from "../core/inbox.ts";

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

/** Files to read per poll, so a burst of events (one file each) drains quickly. */
export const FILES_PER_POLL = 8;
/** Old files waiting at launch removed unread per poll. */
const DROPS_PER_POLL = 20;

/** What was waiting when the app started (history, never celebrated); set by the first listing. */
let startup: StartupMarks | null = null;
/** Recently handled files, so a file whose remove failed is not read twice. */
const handled: string[] = [];
const HANDLED_MEMORY = 16;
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
 * One inbox step: list, then read and remove up to FILES_PER_POLL of the oldest files. Returns null while a call is
 * pending or after the reader stopped. Never rejects.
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

  if (startup === null) startup = startupMarks(files);
  const marks = startup;

  const events: InboxEvent[] = [];
  let skipped = 0;
  let reads = 0;
  let drops = 0;
  let problem = "";
  for (const file of files) {
    const path = `${DIR}/${file.name}`;
    if (isStaleFile(file.name, marks)) {
      // A backlog from before launch: only the newest few are shown as history.
      if (drops >= DROPS_PER_POLL) continue;
      drops++;
      const res = await fetch(`${API}/remove?path=${path}`, { method: "DELETE" });
      if (res.status === 403) return refused();
      continue;
    }
    if (reads >= FILES_PER_POLL) break;
    reads++;
    if (handled.includes(file.name)) {
      // Read before but its remove failed: only try the remove again.
    } else if (file.size > MAX_FILE_BYTES) {
      console.error(`chattap inbox: ${file.name} is ${file.size} bytes, removed unread`);
    } else {
      const readRes = await fetch(`${API}/read?path=${path}`);
      if (readRes.status === 403) return refused();
      if (readRes.status !== 200) return finish("error", events, skipped, `read HTTP ${readRes.status}`);
      const parsed = parseInboxFile(await readRes.text(), now, isBackfillFile(file.name, marks));
      for (const ev of parsed.events) events.push(ev);
      skipped += parsed.skipped;
    }
    remember(file.name);
    const removeRes = await fetch(`${API}/remove?path=${path}`, { method: "DELETE" });
    if (removeRes.status === 403) return refused();
    if (removeRes.status === 200) forget(file.name);
    else problem = `remove HTTP ${removeRes.status}`;
  }
  return finish("ok", events, skipped, problem);
}

function remember(name: string): void {
  if (!handled.includes(name)) handled.push(name);
  if (handled.length > HANDLED_MEMORY) handled.shift();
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
