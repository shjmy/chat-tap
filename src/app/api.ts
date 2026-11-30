// The BUSY Bar calls the app makes, with plain fetch.
//
// busy-lib's client would bring every endpoint of the API into the heap and wrap each call in an
// AbortController and a timer. The app needs only draw, clear, play a sound and read its settings.

const BASE = `http://${__BUSY_ADDR__}/api`;
const JSON_HEADERS = { "Content-Type": "application/json" };

/** Turns a failed answer into an Error that names the status and the start of the body. */
async function failure(res: Response): Promise<Error> {
  let body = "";
  try {
    body = await res.text();
  } catch {
    // The status is enough.
  }
  return new Error(`HTTP ${res.status} ${body.slice(0, 120)}`);
}

/** POST /api/display/draw at priority 50. `elements` are already plain objects. */
export async function draw(appId: string, elements: readonly unknown[]): Promise<void> {
  const body = JSON.stringify({ application_name: appId, priority: 50, elements });
  const res = await fetch(`${BASE}/display/draw`, { method: "POST", headers: JSON_HEADERS, body });
  if (!res.ok) throw await failure(res);
}

/** DELETE /api/display/draw for the given element ids (all of the app's elements when omitted). */
export async function clear(appId: string, ids?: readonly string[]): Promise<void> {
  const body = JSON.stringify(ids === undefined ? { application_name: appId } : { application_name: appId, element_ids: ids });
  const res = await fetch(`${BASE}/display/draw`, { method: "DELETE", headers: JSON_HEADERS, body });
  if (!res.ok) throw await failure(res);
}

/** POST /api/audio/play: one of the app's own sounds, by its path in the package ("sounds/chime.snd"). */
export async function play(appId: string, path: string): Promise<void> {
  const body = JSON.stringify({ application_name: appId, path });
  const res = await fetch(`${BASE}/audio/play`, { method: "POST", headers: JSON_HEADERS, body });
  if (!res.ok) throw await failure(res);
}

/** GET /api/apps/settings: the saved values, or the defaults. Null when the bar did not answer. */
export async function readSettings(appId: string): Promise<Record<string, unknown> | null> {
  try {
    const res = await fetch(`${BASE}/apps/settings?app_id=${encodeURIComponent(appId)}`);
    if (!res.ok) return null;
    const answer = (await res.json()) as { values?: unknown } | null;
    const values = answer?.values;
    return values !== null && typeof values === "object" ? (values as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}
