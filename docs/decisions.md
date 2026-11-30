# Decisions

Calls made during the build. `plan.md` is the source of truth for scope; `requirements.md` has the platform research. Add a line here for every call you make.

## Setup and day-one tests (2026-11-30)

- **D1. Project made with `busy-emulator create`**, app id `io.github.shjmy.chattap`, name "Chat Tap", subtitle "Thank your supporters on camera, never miss a chatter". `api_version` 27.14.0 so the app installs on firmware 1.3.1; the Streamer.bot inbox (which needs `/api/storage`, firmware 1.4.1+) detects a refusal and says so instead. Heap 192 KiB.
- **D2. Unit tests run on the system Node 22** with `--experimental-strip-types` (`npm test`), as a dev aid only. No test dependencies.
- **D3. robotty works from the bar** on firmware 1.3.1 (HTTP/1.0) and 1.5.1 (HTTP/1.1): `limit=3` returned in about 1.4 s. USERNOTICE `sub`, `resub`, `viewermilestone`, CLEARCHAT and `highlighted-message` were seen live. Tag order varies per line.
- **D4. Backfill is never celebrated.** An offline channel's first reply is up to a day old. The first poll after launch only sets the cursor and fills the running chat; nothing from it reaches the front or the queue.
- **D5. Text:** the `small` font draws non-ASCII as boxes; `global` draws accents and CJK. Names fall back to the login when the display name is not ASCII. Message text on the back is sanitised to printable ASCII (non-ASCII runs become one `?`, emoji dropped).
- **D6. Pixel art uses `xpmbitmap` elements** (works on 1.3.1 and 1.5.1, up to 32 colours).
- **D7. No "set BUSY" feature.** Starting BUSY quits a running JS app (seen in the emulator). Start = hold is a focus mode inside the app: the front goes calm, sounds mute, events keep queuing.
- **D8. One draw priority (50).** After an app draws at 90 its own priority-50 draws are refused with 409, so mixing priorities breaks the app.
- **D9. Controls.** OK = handle the top queue item (a paid item plays "TY NAME" on the front). Long OK = clear all paid items. Wheel = scroll the queue, past the end the running chat page. Start = hold (focus) on and off. Long Start = privacy: hide all viewer text on both screens. Back = exit (long Back is the firmware's).
