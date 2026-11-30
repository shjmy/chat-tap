# Chat Tap: platform requirements and data sources

Platform engineer's research, 2026-11-30. Research only, no app code. Anything I could not observe or read in source is marked *unverified*.

## Summary

- **Primary path: poll recent-messages.robotty.de straight from the bar.** It is live today, needs no key or helper, returns raw Twitch IRC lines with full tags, and has an `after=<ms>` parameter so each poll downloads only new lines. It works for judges in the emulator.
- **Fallback path: a storage "inbox" on the bar, fed from the PC.** Streamer.bot (a C# action) is the main feeder, and a small anonymous-IRC Python script is the backup. This is also the only route to YouTube Super Chats and Streamlabs/StreamElements tips.
- Twitch Hype Chat ended in November 2023. "Paid messages" on Twitch today means Bits cheers (including Bits Power-ups) plus subs and gift subs.
- YouTube should come **later**, through Streamer.bot, and stay out of the contest PR.
- New fact from the emulator repo: **firmware 1.5.1 exists**, and its `fetch` sends HTTP/1.1 and handles chunked bodies. Bars on 1.3.1 and 1.4.1 still send HTTP/1.0, so test both.
- **BUSY status question answered from the API spec:** an active BUSY session draws at priority 90. A draw at the app's default priority of 50 is refused while BUSY runs, so the app must draw at 90 or higher to stay visible.

## 1. Getting Twitch chat in

### 1a. Keyless chat-history service (recent-messages.robotty.de)

**Status.** The service is running. A WebFetch of `/api/v2/recent-messages/xqc?limit=5` on 2026-11-30 returned live messages. The repository's latest commit is from 2026-11-27, so it is maintained. It is AGPL-3.0 and run by one volunteer (randers), so it is a single point of failure.

**Response format.** The response is JSON: `{"messages":[...], "error":null, "error_code":null}`. Each item is one raw IRC line with all Twitch tags, plus `historical=1` and `rm-received-ts` (milliseconds). The tags I saw were `badges`, `badge-info`, `mod`, `subscriber`, `first-msg`, `returning-chatter`, `display-name`, `color`, `emotes`, `id`, `room-id`, `user-id`, `tmi-sent-ts`, `flags`, `client-nonce` and the `reply-*` tags.

**Size.** A plain message is about 380 to 480 bytes. A reply runs about 750 bytes because it carries the parent message body.

**Event coverage.** The listener stores every channel message: PRIVMSG, USERNOTICE, CLEARCHAT, CLEARMSG, NOTICE and ROOMSTATE (`irc_listener.rs`). That means subs, resubs, gift subs, raids, announcements and viewer milestones should all be present, and cheers arrive as PRIVMSG with a `bits` tag. My live sample of 5 lines contained only PRIVMSG, so the USERNOTICE coverage is confirmed from source and *not observed live*.

**Parameters** (from `get_recent_messages.rs`):

| Parameter | What it does |
|---|---|
| `limit` | Returns the newest N messages. Capped at the buffer size. |
| `after` and `before` | Unix timestamps in milliseconds, compared against the received time. `after` is strictly greater-than and is truncated to milliseconds so the boundary is clean. |
| `hide_moderated_messages` | Leaves out messages that were later deleted or timed out. |
| `hide_moderation_messages` | Leaves out CLEARCHAT and CLEARMSG lines themselves. |
| `clearchat_to_notice` | Turns CLEARCHAT into readable notices. |

The poll pattern is therefore `?limit=30&after=<last rm-received-ts>&hide_moderated_messages=true`.

**Joining channels.** The first request for a channel makes the bot join it. That first response carries `error_code: "channel_not_joined"` and no messages, and the join is checked again after 5 seconds. The service keeps the channel while requests continue, and leaves about 24 hours after the last request. Messages are kept at most 24 hours. The homepage says 800 messages per channel, while the code default is 500, so the live cap is *unverified*. A channel owner can block the service for their channel, and requests then fail with `channel_ignored`.

**Rate limits and terms.** There is no rate limiter in the application code, and no terms or acceptable-use page. CORS is open to any origin. The privacy policy (2020) relies on GDPR "public interest", stores data in Germany and does not mention requester IP logs. Any limit at the public instance's reverse proxy is *unverified*. Be polite anyway: poll no faster than every 5 seconds, back off on errors, and consider telling the operator about the app.

**HTTP/1.0.** Whether the public instance answers HTTP/1.0 cleanly is *unverified*. It probably does, because most reverse proxies send Content-Length or close the connection. Test it on day one on firmware 1.3.1 and 1.4.1 in the emulator.

**Alternatives.**

- **rustlog** (the software behind logs.ivr.fi) supports `/channel/<name>/<y>/<m>/<d>?raw&reverse&limit=N`. It has no `after` parameter, and the undated `/channel/<name>` redirects, which the bar will not follow. It logs only channels its admin has added. logs.ivr.fi blocked my fetch (robots.txt), so whether it covers any particular channel is *unverified*.
- **justlog** is the older predecessor of rustlog and has the same model. Neither one is a general-purpose source.

Sources: [recent-messages](https://recent-messages.robotty.de/), [privacy](https://recent-messages.robotty.de/privacy), [recent-messages2 source](https://github.com/robotty/recent-messages2), [rustlog](https://github.com/boring-nick/rustlog).

### 1b. Anonymous IRC or EventSub

The bar can do neither. The rules say "`fetch` polling only: no WebSockets" and the bar accepts no inbound connections. Twitch IRC is TCP or WebSocket, EventSub WebSocket needs a socket, and EventSub webhooks need a public HTTPS endpoint that answers a challenge.

**Anonymous IRC in a helper.** About 60 lines of Python: connect as `justinfanNNNN`, request the `twitch.tv/tags` and `twitch.tv/commands` capabilities, join the channel, filter, and POST to the bar. It gives the same data as robotty in real time. Twitch still documents IRC but recommends EventSub. Anonymous access working in late 2026 is *unverified* but widely relied on.

**EventSub.** `channel.chat.message` needs a **user** token with `user:read:chat`. WebSocket transport only accepts user tokens, and webhooks need an app token plus `user:bot` and `channel:bot` grants ([Twitch auth guide](https://dev.twitch.tv/docs/chat/authenticating/)).

- Any account's token can read chat. The chat message event carries cheer data, and `channel.chat.notification` carries subs, gifts and raids, so bits and subs are visible without the broadcaster's own grant (*unverified in detail*).
- The broadcaster's (or a moderator's) authorization is needed for follows (`moderator:read:followers`), for channel point redemptions without text, and for `channel.cheer`, `channel.subscribe` and `channel.bits.use` (*from memory, unverified*).

Verdict: EventSub adds OAuth and an app registration and is not worth it for an MVP.

### 1c. PC helper writing into the app's storage

These facts come from the emulator repository, cloned on 2026-11-30: the firmware OpenAPI 27.16.0 file, `files-api.mjs`, `device-api.test.mjs` and the project `AGENTS.md` template.

**Endpoint.** `POST /api/storage/write?path=...&append=0|1` with a raw `application/octet-stream` body. There are also `read`, `list`, `remove`, `mkdir` and `rename`. Paths must match `^/ext(/[a-zA-Z0-9._\-]*)*$`.

**Where the files live.** Inside the app, `/ext/data` maps to `/ext/apps_data/js_apps/<app-id>/`. The helper writes to `/ext/apps_data/js_apps/<app-id>/in/<seq>.txt`. The app reads `http://localhost/api/storage/read?path=/ext/data/in/<seq>.txt`, which is local and takes about 0.1 s, and removes each file after reading it. Using one file per batch avoids races between the helper appending and the app truncating.

**Firmware gate.** App access to `/api/storage` needs firmware 1.4.1 (API 27.15.0) or later. On 1.3.1 it gets a 403, so the inbox mode must say "needs firmware 1.4.1". A refused path on 1.4.1 can hang the app's `fetch`, so keep paths exact.

**Do not use localStorage as the inbox.** It lives in `/ext/apps_data/jsrunner/<id>.localstorage.json`. It is most likely loaded when the app launches, so the app would not see the helper's writes while it runs (*unverified*).

**Authentication** ([HTTP API docs](https://docs.busy.app/bar/dev/http-api)):

- USB at `http://10.0.4.20/api` needs no authentication.
- Wi-Fi is off by default. The owner turns on HTTP API access in the local web interface and sets a password, and the helper sends it in the `X-API-Token` header.
- The cloud API at `api.busy.app` takes a Bearer token. Whether it can write app storage is *unverified*.

**Emulator.** It exposes the same API at `http://127.0.0.1:8640` with no authentication, and requests from the computer may write anywhere under `/ext`. A helper or Streamer.bot can therefore be demonstrated against the emulator.

### 1d. Streamer.bot as the source

**Push (recommended).** Streamer.bot's "Fetch URL" sub-action supports **GET only**, so it cannot write to the bar. An "Execute C# Code" sub-action using `HttpClient.PostAsync` can, and Streamer.bot documents exactly this pattern ([Fetch URL](https://docs.streamer.bot/api/sub-actions/core/network/fetch-url), [HTTP POST example](https://docs.streamer.bot/examples/http-post)). We would ship one C# action that formats the event as one compact line and POSTs it to the storage inbox.

What this buys: Twitch, YouTube, Kick, TikTok (through TikFinity), Streamlabs and StreamElements tips, and Ko-fi, all through triggers the streamer already has. It needs no Chat Tap helper install.

**Poll (not recommended).** Streamer.bot's HTTP server exposes `DoAction`, `GetActions` and `GetCredits` ([HTTP server](https://docs.streamer.bot/api/servers/http)). `GetCredits` lists this session's cheers, subs, follows and similar, but it has no chat and probably no message text or timestamps (*unverified*). Binding it to the LAN is also *unverified*. Pushing is the better design.

### Recommendation

| | Path | Why |
|---|---|---|
| **Primary** | Keyless robotty poll from the bar | Zero setup, works in the emulator for judges, covers every Twitch event that matters on camera. |
| **Fallback** | Storage inbox, fed by Streamer.bot (C# action) or the backup Python IRC script | Survives a robotty outage. It is the only route to YouTube and tips, and it adds real-time latency. |

The inbox should use the same compact line format as the parser's output, so that any feeder works.

## 2. Paid and highlight events per path

Key: Y = yes, P = partly, N = no.

| Event | Robotty poll | Anon IRC helper | EventSub (user token / broadcaster) | Streamer.bot |
|---|---|---|---|---|
| Bits cheers (`bits` tag) | Y | Y | Y / Y | Y |
| Subs, resubs, gift subs (USERNOTICE `sub`, `resub`, `subgift`, `submysterygift`) | Y (from source) | Y | Y / Y | Y |
| Hype Chat | N | N | N | N |
| Bits Power-ups (gigantified emote, message effects) | P | P | P / Y via `channel.bits.use` | Y *unverified* |
| Channel points | P | P | N / Y | Y |
| First-time chatter (`first-msg=1`) | Y | Y | N *unverified* | Y |
| Mod, VIP and broadcaster badges | Y | Y | Y | Y |
| Raids (USERNOTICE `raid`) | Y | Y | Y | Y |
| Follows | N | N | N / Y (mod or broadcaster) | Y |
| Streamlabs and StreamElements tips | P | P | N | Y |
| YouTube Super Chat, Super Stickers, memberships | N | N | N | Y |

Notes on the rows:

- **Hype Chat** ended in November 2023 ([PC Gamer](https://pcgamer.com/no-one-liked-twitchs-hype-chat-feature-so-its-being-killed-off-just-5-months-in)). There is nothing to build for it.
- **Power-ups (partly).** These arrive as a PRIVMSG with a `msg-id` such as `gigantified-emote-message`, which is *unverified*, and possibly without a `bits` tag.
- **Channel points (partly).** Only rewards that take text input show up in IRC, with a `custom-reward-id` tag. "Highlight my message" shows up as `msg-id=highlighted-message`.
- **Tips (partly).** A tip shows up in chat only if the tip bot posts a chat line about it, which the app would have to pattern-match (*unverified*).
- Sources: [Twitch IRC tags](https://dev.twitch.tv/docs/irc/tags). That page lists the USERNOTICE ids `sub`, `resub`, `subgift`, `submysterygift`, `giftpaidupgrade`, `raid`, `bitsbadgetier` and `viewermilestone` (watch streaks).

**For the front screen,** a gift bomb sends one `submysterygift` plus N `subgift` lines. Show the summary line and drop the per-recipient lines that share its `msg-param-origin-id`.

## 3. YouTube

**`liveChatMessages.list`.** It costs 5 quota units per call ([docs](https://developers.google.com/youtube/v3/live/docs/liveChatMessages/list)). The page does not state the auth requirement. Plain API keys are widely reported to work for public streams (*unverified*).

The default quota is 10,000 units a day, which is 2,000 calls:

| Poll interval | Coverage per day |
|---|---|
| 5 s | 2.8 hours |
| 10 s | 5.6 hours |
| 15 s | 8.3 hours |
| 20 s | 11 hours |

Finding the `liveChatId` costs one more `videos.list` call.

Responses are too big for the bar. `maxResults` is 200 to 2000 (default 500), so a first response with snippet and author can run to hundreds of KB, well past the roughly 70 KiB that `res.json()` handles at a 128 KiB heap. The standard `fields=` partial-response filter would shrink it, but it is still risky.

**`liveChatMessages.streamList`** now exists. It is a server-streaming call (gRPC, with a web form), costs 5 units per call, and accepts an API key or OAuth ([streaming guide](https://developers.google.com/youtube/v3/live/streaming-live-chat)). One long-lived connection makes it far cheaper on quota, but how long a connection stays open is *unverified*. The bar cannot hold it open: there are no sockets, and there is a 5-second inactivity timeout. It is a helper-only option. It delivers `superChatEvent`, `superStickerEvent`, `newSponsorEvent`, `memberMilestoneChatEvent` and `membershipGiftingEvent`.

**`superChatEvents.list`** needs OAuth (`youtube.readonly` or similar) and covers the last 30 days ([docs](https://developers.google.com/youtube/v3/live/docs/superChatEvents/list)).

**Keyless scraping** of YouTube's internal live-chat endpoint works technically. It breaks YouTube's Terms of Service, which forbid automated access other than by search engines, and it fails catalog review on "no bypassing" grounds. Do not ship it.

**Verdict: later.** Do not put it in the PR. If time allows, the stretch goal is a README recipe for Streamer.bot's YouTube triggers into the inbox, with no YouTube code in the app.

## 4. Demo mode for judges

1. **Live, no account.** Ship with `source = demo` when the channel field is empty. The settings help text should suggest typing any big live channel. Pick 2 or 3 channels on submission day from a "top live" list, and say in the README that the channel must be live. Constantly busy channels give a convincing back-screen stream. Paid events will be rare in any 2-minute test, which is exactly why the replay is needed.
2. **Scripted replay** (`source = demo`, or a long OK press). A built-in 60 to 90 second script that feeds the real parser with raw IRC lines covering every event type:
   - chat flood on the back
   - a first-time chatter
   - a mod message
   - a mention of the streamer
   - a `!bar` message
   - cheers of 100 and 5,000 bits
   - a resub with a message
   - a 10-gift bomb
   - a raid of 250
   - a filtered bad word, shown as hidden
   - a deleted message being retracted

   Because it runs the same parser path, the demo also proves the parser works.
3. **Inbox demo** for our own video. Run `curl -X POST "http://127.0.0.1:8640/api/storage/write?path=/ext/apps_data/js_apps/<id>/in/1.txt" --data-binary @event.txt` against the emulator, or the Streamer.bot action, with a GIF in the README.
4. **When the network fails:**
   - keep the last screen with a small "stale" dot
   - back off 5, 10, 30, then 60 seconds
   - after 3 failures, show "OFFLINE · OK = demo"
   - show `channel_not_joined` as "Joining..." and retry after 6 seconds
   - show `channel_ignored` as "Channel opted out"
   - never let a rejected `fetch` stop the poll loop, and catch every promise

## 5. Limits and risks

**Heap.** Messages are 0.4 to 0.75 KB each, so `limit=30` comes to about 15 to 25 KB. That is fine at the 128 KiB default. Set `heap_size_kib` to 192 for headroom and parse with `indexOf` rather than building full tag maps. The `global` font's metrics alone take about 60 KiB, so avoid `render()` with it.

**Busy channels.** On channels with more than 30 lines in 5 seconds, `limit` keeps only the newest lines, so highlight events can fall into the gap. Either raise the limit to 60 on a bigger heap, or treat big channels as "best effort" in the README. A streamer's own mid-size channel is the real use case.

**Latency.** HTTPS costs about 1.5 s per request on the bar. A 5-second poll means about 2 to 7 seconds behind chat, which is fine for a desk alert. The inbox path is close to real time.

**HTTP version.** Firmware 1.3.1 and 1.4.1 send HTTP/1.0, so the server must not rely on chunked encoding. Firmware 1.5.1 sends HTTP/1.1 and strips chunk framing. Set `api_version` 27.14.0 if the app does not need the inbox, or 27.15.0 if it does.

**Text on the screens.** The emulator guide says text elements are ASCII and other letters "may come out as a box". The `global` font (11 px) probably covers more scripts (*unverified*; check in the emulator). Plan for this:

- Use the login (always ASCII) when `display-name` is not ASCII.
- Replace emoji and unsupported characters with a single placeholder.
- Twitch emotes are plain words, so they render.
- Mapping the top few emotes to tiny bitmaps is a stretch goal.

**UGC and filter.** The front faces the camera. By default it shows only the event, the name and the amount, and message text on the front is a setting that is off by default. The back shows text after a built-in blocklist plus the user's own words. Additional rules:

- Use `hide_moderated_messages=true`.
- Act on CLEARMSG and CLEARCHAT to pull messages already shown.
- `!bar` gets a mods-and-subs-only option and a cooldown.
- These rules follow the Google Play and App Store UGC policies cited in the Catalog Terms.

**Privacy.** The bar sends the channel name and its own IP to robotty.de in Germany. Chat contains usernames, which are personal data processed on the device. Include a short privacy note in the README that links to [robotty's policy](https://recent-messages.robotty.de/privacy), and state that nothing leaves the bar except that request.

**Third-party reliance.** robotty has no documented limits or SLA, and it is one person's service. If it disappears, the inbox path is the fallback. Avoid polling when the app is paused.

**Storage wear.** I assume `/ext` is flash or SD storage (*unverified*). The helper should write at most one batch file every 1 to 2 seconds, send highlights plus a capped amount of chat, and the app should delete files after reading them. Write `localStorage` only for pins and settings, never per message.

**BUSY status.** The OpenAPI `priority` description says that standard built-in apps use 10, an "active BUSY/CUSTOM work session = 90", and a draw is accepted only at priority greater than or equal to the running one. On 1.5.1, `DELETE /api/display/draw` returns 409 while the timer runs.

So if Chat Tap sets BUSY, its default priority-50 draws are refused. It must draw at 90 to 100, or leave the screen to BUSY and use only `led_notification_color` and sound. Whether drawing over BUSY fits the design guidelines, and how it looks on a device, is *unverified*. Test it in the emulator: start the app, set BUSY, take a screenshot.

## 6. Build checklist (MVP)

| Part | Days |
|---|---|
| Source module: robotty poller (`after`, `limit`, backoff, join states, stale flag) | 0.5 |
| Inbox reader: list, read, remove `/ext/data/in`, firmware gate, line format spec | 0.5 |
| Parser: IRC tags and the commands PRIVMSG, USERNOTICE, CLEARMSG and CLEARCHAT into compact event objects | 0.5 |
| Classifier and filter: paid and highlight rules, blocklist, mention, `!bar`, mods-only, gift-bomb dedupe | 0.5 |
| Queue: priority queue, cap, history ring for the wheel, retraction | 0.25 |
| Front renderer: colour icon per event, scroll, LED blink, sound per type, priority handling | 0.75 |
| Back renderer: 6-row running chat, badges, queue depth, source and status line | 0.75 |
| Settings fields: source, channel, your name, poll seconds, event toggles, minimum bits, front text on or off, extra blocked words, sound | 0.25 |
| Demo script: raw-IRC replay covering every event | 0.5 |
| Streamer.bot C# action and one-page recipe (Python IRC script optional) | 0.5 |
| README, privacy note, screenshots, tests on 1.3.1, 1.4.1 and 1.5.1 | 0.5 |
| **Total** | **about 5.5 days** (about 4.5 without the inbox and Streamer.bot) |

Day-one tests, before anything else:

1. robotty over HTTP/1.0 on firmware 1.3.1 in the emulator.
2. A non-ASCII name drawn in `small` and in `global`.
3. A draw at priority 90 while BUSY is running.
