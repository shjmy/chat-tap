// Runs one robotty request for the poller in src/core/poller.ts. No timers here: the app's loop decides when to
// call pollRobotty() (planRequest(state).atMs says when the next one is due). At most one request is in flight;
// a call made while one is pending, before it is due, or after polling stopped returns null and does nothing.

import { onError, onResponse, planRequest } from "../core/poller.ts";
import type { PollerState, PollStep } from "../core/poller.ts";

let inFlight = false;

/** True while a request is pending. */
export function isRobottyBusy(): boolean {
  return inFlight;
}

/**
 * Sends the next request if it is due and none is pending, and returns the poller's step (new state, raw IRC
 * lines, status). Never rejects: network failures become an onError() step.
 */
export async function pollRobotty(state: PollerState, now: number = Date.now()): Promise<PollStep | null> {
  if (inFlight) return null;
  const plan = planRequest(state, now);
  if (plan === null || plan.atMs > now) return null;

  inFlight = true;
  try {
    const res = await fetch(plan.url);
    // Read the body even for errors: robotty explains joins and opt-outs in it.
    const body = await res.text();
    return onResponse(state, res.status, body, Date.now());
  } catch (e) {
    // Firmware 1.3.1 rejects with a string, 1.4.1 and later with a TypeError.
    return onError(state, errorText(e), Date.now());
  } finally {
    inFlight = false;
  }
}

function errorText(e: unknown): string {
  return String((e as { message?: unknown } | null)?.message ?? e);
}
