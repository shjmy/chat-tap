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

## Parser and safety (core)

- **D10. Backfill = `at <= cursor`.** `historical=1` is on every robotty line, so it is ignored. `at` is `rm-received-ts`, else `tmi-sent-ts`.
- **D11. Gift bombs are tied by `msg-param-community-gift-id`** (fallback `msg-param-origin-id`). Recipient lines of a known bomb are dropped; if the summary fell into a poll gap they count as single gifts.
- **D12. Tiers.** Bits 1/100/1000/5000/10000, gifts 1/5/10/20/50, raids 1/10/50/200/1000 viewers map to tiers 1 to 5. Prime and tier-1 subs are tier 2, tier-2 subs 3, tier-3 subs 4. Holds 4/6/8/10 s, tier 5 until OK (capped at 15 s). Colours are softened for webcams: grey, purple, teal, blue, soft red.
- **D13. Word filter.** A small built-in list of severe slurs (stored rot13), whole-word matching after folding leetspeak, accents and Cyrillic/Greek look-alikes; user words from settings. Names are checked more strictly (a long blocked word anywhere in the name) and fall back to "a supporter". Text is masked before it is sanitised to ASCII.
- **D14. Demo.** An 80 s looping script of raw IRC lines through the real parser: first-timer, mention, cheers at every tier, sub, resub, a mod `!tap` signal, a highlighted message, a 20-gift bomb, a raid of 250, a deleted message and a blocked word ("frak", added as a demo-only user word to show the setting working).

## Model

- **D15. Queue order:** mod signals on top, everything else oldest first. Every cheer is paid on the back, even below the front's minimum. Capped at 30; oldest non-paid items go first.
- **D16. Front order:** tier-5 cards first, then thanks and focus notices, then by tier, oldest first. A card on screen is never interrupted unless its sender is timed out or banned.
- **D17. Gifts by the same gifter within 10 s roll into one card** (amount rolls up, hold restarts).
- **D18. Hold-back:** chat text appears on the back 2 s after it arrives, so a message deleted at once is never shown.
- **D19. Clear chat keeps paid items** in the queue: supporters still deserve a thanks.
- **D20. Focus (Start):** cards and sounds stop, the queue keeps filling; on release one "+N" card plays.
- **D21. OK on a paid item plays "TY NAME"; long OK clears every paid item with one "TY ALL" card.**

## Sources

- **D22. robotty polling:** every 5 s, first request `limit=20` (backfill), then `limit=40&after=<cursor>`; `channel_not_joined` retries after 6 s; `channel_ignored` stops; errors back off 5/10/30/60 s, "offline" after 3. Channel names are normalised (URL, `#`, `@` stripped) and never repaired.
- **D23. Inbox line format v1** (`docs/inbox-format.md`): `v1|kind|platform|id|login|display|amount|unit|text`, one file per batch in `/ext/data/in`, read oldest first and deleted. Files waiting at launch are backfill. A 403 means firmware 1.3.1: the inbox says "needs firmware 1.4.1".
- **D24. Streamer.bot action** (`streamerbot/ChatTapInbox.cs`) posts one line per event to the bar's storage API. Argument names are best guesses until tested in Streamer.bot.

## App wiring (2026-11-30)

- **D25. Speed budget.** The bar's JS is slow: the word filter and wrapping cost milliseconds per line. Each message is cleaned once (cache by id), the back builds only the rows it shows, it is rebuilt about once a second (at once after a button), and it waits while a card enters so the entrance gets every frame. Measured on a busy live channel: front about 15 ms, back about 45 ms, one draw request about 45 ms.
- **D26. Chimes are our own** (`tools/make-sounds.py`, sine bells, raw 16-bit 44.1 kHz): `hi` for first-timers, `chime` for tiers 1-2, `chime3` for tier 3, `fanfare` for tiers 4-5, `mod` for mod signals. At most one every 0.9 s; the loudest cue wins. Thanks and focus notices are silent.
- **D27. A mod's `!tap` text is shown without the prefix** next to its MOD tag.
- **D28. Offline does not switch to the demo.** The back says OFFLINE and polling keeps backing off; mixing scripted events into a real queue would be confusing.
- **D29. Tested** on firmware 1.3.1, 1.4.1 and 1.5.1 with a live channel, the demo, and the inbox (curl into the emulator's storage). The inbox works on 1.5.1 with `api_version` 27.14.0.
- **D30. Inbox tips, follows and memberships are read but not shown yet** (`toChatEvent` drops them). Cheers, subs, gifts, raids and chat from the inbox work.

## After the README (2026-11-30)

- **D31. "Facing me" placement** (setting `faces`, default `camera`). Streamers often have little room between them and the monitor, so the back screen can be hard to see. With `faces = me` the bar is assumed off camera: between cards the front shows the selected queue item (icon, short tag, name cut to fit, the message scrolling) and "+N" for the others. The same text rules as the back apply: hold-back shows "...", private mode "(hidden)". Paid cards still play, and focus mode shows the calm idle screen. Front tags drop the "$" (the icon says it is paid) to leave room for the name: `1.5K`, `14M`, `NEW`, `x20`, `250`, `YOU`, `MOD`, `HL`. The settings file `version` went to 2 so the bar picks up the new field.
- **D32. Screen mirror** (`tools/mirror.py`, optional). The bar's local API answers `GET /api/screen?display=0|1` with base64 text: the front as 72x16 pixels of 3 bytes (B, G, R), the back as 160x80 of 4-bit grey, two pixels a byte, low nibble first. The bar sends no CORS header, so a hosted page can't read it; a small Python server (standard library only) passes it to a local page. It asks the bar at most every 0.5 s, shared by all tabs, and the page slows to every 3 s while hidden. A full companion app is left as a README idea: the bar can't serve, and writing the queue to storage on every change would wear the flash. Checked only in the emulator (1.5.1).

## Review pass (2026-11-30)

A one-time review (ponytail-review) of the whole app. Trims applied: one `tierOf` in tiers.ts, the model's tables are required options (no placeholder tables), unused exports removed, one `MAX_HOLD_MS`. Fixes:

- **D33. After a failed draw, clear all of the app's elements and redraw everything.** Resetting the "drawn" lists alone left stale elements (viewer text, an ended card) on screen. Clearing the old ids one by one is no good either: `DELETE /api/display/draw` answers 400 when any id is already gone.
- **D34. The back rebuilds on change, or every 5 s at most when idle** (was every second whatever happened). Deletes and timeouts now mark it changed.
- **D35. The demo starts over after a clock jump** instead of replaying every missed line in one frame.
- **D36. The inbox reads up to 8 files per poll** (was 1), so a burst of events no longer queues up behind chat. At launch it notes the newest waiting file's number: everything up to it is history (the old 64-name list let older events be celebrated). Of a long backlog only the newest 20 are read; older files are removed unread. A hung storage call now shows OFFLINE.
- **D37. After a full robotty reply, poll again after 4 s** (robotty's fastest allowed pace). Busy channels stay best effort, said in the README. `LIMIT` stays 40 until the heap cost of a bigger reply is measured.
- Not changed: the 2 s hold-back for deletes (D18) is shorter than the 5 s poll, so a message deleted just after it was fetched can show for a few seconds. Making it 6 s for Twitch would delay all queue text; left for the author to decide.

## Card animations (2026-11-30)

- **D38. One animation engine, two styles** (setting `animations`, settings file version 3). A design review (Fable 5.2, prototypes on a copy of the app) found the name was the smallest thing on a card and cards just vanished. **Hype** (the author's pick, default): a build-up by tier (0, 0, 200, 300, 400, 400 ms; capped so a top-tier card shows within half a second), the card opens from the middle, the name alone in bold for 1.25 s (if it fits; long names skip it), then the icon drops in and the amount counts up and lands with a white frame; sparks fly on tier 3+; the thank-you heart beats for a second; tier 4+ icons hop; cards leave with a 375 ms close. **Still**: cut in, cut out, a static frame, no flash or sparkles. A card cut by a delete or timeout skips its exit. The back waits 3 s during a Hype entrance (was 1.5 s). Measured in the emulator: 6 to 10 front updates a second during entrances, about 5 on a held top-tier card. Not yet measured on a real bar.
- **D39. Hype's effects are played by the bar** (`src/animations/fx_*.anim`, made by `tools/make-anims.py`). A real bar redraws from JS only about 3.5 times a second, too slow for sparks and a flash; the firmware plays animation files at 25 fps. One file per colour (tiers 2-5, thanks, first), each with three sections: `enter` (build-up, the card opening from the middle, a flash, sparks, the border fading in), `idle` (a still border; a chasing comet border on tiers 4-5) and `close` (bars shut to a line, a dot, black, 560 ms). The file is one element above the text (`f.fx.<card id>`), so a new card always gets a fresh element: re-using one after a finished one-shot section left the screen black in the emulator. `idle` is queued behind `enter` with `await_previous_end`. Tier 1, mod and focus cards keep the JS-only path; Still uses no files. The JS keeps the name beat, count-up, icon settle, hop and heartbeat. The generator and art are our own (Python standard library); the container layout follows the firmware's published file-format notes, and nothing comes from BUSY's GPL encoder or examples. Frames store only the pixels that changed, without run-length packing, whose exact layout is only given in GPL code. Six files, about 325 KB raw; the package is about 250 KB. `tests/anims.test.ts` keeps the colours, build-up lengths and sections in step with the app. Checked in the emulator only.

## Standing out (2026-12-05)

- **D40. End credits** (`src/core/credits.ts`). A six-persona review of the contest entries asked for an ending: at the end of a stream, everyone who supported it since the app started rolls across the front like film credits. A title ("TONIGHT'S SUPPORTERS"), one page per supporter (their kind's art in their tier colour, the name, the biggest thing they did: bits and gifts add up, a sub shows its months, a raid its viewers), "AND N MORE" past 20, then "THANKS FOR WATCHING". Biggest tier first, then the larger amount, then who came first. Pages slide up (250 ms) and stay 1.8 s (2.6 s for tiers 4-5); a full roll is at most about a minute. It is a card of its own kind, so it waits until every other card has played and is not cut at the usual 15 s. Started by a long wheel press when no paid item is left to thank (the press that otherwise says TY ALL), by the inbox's new `end` line (Streamer.bot's Stream Offline trigger; the trigger name is matched loosely and is not checked against a live Streamer.bot), and at the end of each demo pass (the demo loop is now 110 s and each pass starts with a new audience). A short wheel press stops it. Names off shows only the count. Timed-out or banned supporters leave the roll, and history from before the start never counts. Keyless Twitch chat has no "stream ended" signal, so there it is the long press only.
- **D41. Catalog text leads with "For Twitch streamers" and "on camera"**, and says that an empty channel plays a showreel, so a judge knows to try it.
