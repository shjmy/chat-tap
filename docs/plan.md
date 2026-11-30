# Chat Tap: requirements, panel review and feature plan

Written 2026-11-30. Research only, no code yet. The engineer's research is in [requirements.md](requirements.md). The six persona reports and naming ballots stayed in the author's research notes and are summarised here.

## The short version

- **Chat Tap is buildable with no helper and no account.** The bar can poll a free public Twitch chat-history service (recent-messages.robotty.de) with just a channel name. It was confirmed live on 2026-11-30. A PC helper becomes an optional extra, not a requirement.
- **the author's split is right, but the contents need adjusting.** All six panelists agree: the front (camera-facing) celebrates paid supporters, and the back (owner-facing) is for reading. But five of six say the back should not be a raw running chat, and all six say the front must never show text a viewer typed.
- **Recommended shape:** front = tiered "thank you" moments for Bits and subs (name, amount, pixel art, no message text) plus a living idle screen. Back = a "needs you" queue (paid messages with their text, first-time chatters, mentions, mod signals) that the streamer clears with OK, which plays "TY NAME" on the front for the camera.
- **YouTube is not for the contest build.** It needs the streamer's own key, burns quota, and its replies are too big for the bar. Twitch's rules also discourage showing another platform's activity on a Twitch stream. Later, via the helper, on the back only.
- **Estimate:** about 5.5 days for the MVP below, including the Streamer.bot inbox (about 4.5 without it).
- **the author's decisions (2026-11-30):** queue-first back, yes. Names on the front are a toggle, on by default. The Streamer.bot inbox goes in the contest PR if time allows.

## 1. What we need (requirements)

### Getting Twitch chat in

| Path | How | Judges see it? | Verdict |
|---|---|---|---|
| **Keyless poll (primary)** | The bar fetches `recent-messages.robotty.de/api/v2/recent-messages/<channel>?after=<ms>&limit=N` every few seconds. Replies are raw IRC lines with tags, about 0.4 to 0.75 KB per message. | Yes, real live chat in the emulator. | **Use.** The first request for a channel returns `channel_not_joined` and empty; the service joins it and keeps it for about 24 h after the last request. |
| Helper inbox (fallback, in the PR if time allows) | A PC script or a Streamer.bot C# action POSTs small files to the bar's storage API (`/api/storage/write`, into the app's `in/` folder). The app reads and deletes them. USB needs no auth, Wi-Fi needs the API token. Firmware 1.4.1 or later. | Only if they run the helper (they won't). | In the PR if time allows (the author, 2026-11-30). Covers YouTube, Kick, tips and follows through Streamer.bot. |
| IRC or EventSub direct | Needs WebSockets or an inbound webhook. | n/a | **Impossible on the bar.** |

What the keyless path sees: Bits cheers (`bits` tag), subs, resubs and gift subs (USERNOTICE), raids, first-time chatters (`first-msg`), mod, VIP and broadcaster badges, channel point rewards that take text, and deleted messages and timeouts (CLEARMSG and CLEARCHAT, read from source, *unverified live*). It cannot see follows or Streamlabs/StreamElements tips. **Twitch Hype Chat ended in November 2023**, so "paid" on Twitch now means Bits (including Power-ups), subs and gift subs.

Risks with the keyless source: it is run by one volunteer and publishes no rate limits or terms, so poll politely (about 3 to 5 s, use `after`, small `limit`, back off on errors), credit it in the README, and keep the helper inbox as the escape hatch. Its default reply of about 500 messages would not fit the heap, so always pass `limit`.

### YouTube
`liveChatMessages.list` costs 5 quota units a call, so the default daily quota covers about 5.6 hours at a 10 s poll, and each reply is far too big for the heap. The newer streaming endpoint is gRPC (helper only), Super Chat history needs OAuth, and keyless scraping breaks YouTube's terms. **Verdict: later, through the helper or Streamer.bot, and on the back only by default.**

### Demo mode for judges
1. **On first launch with no channel set: a 60 to 90 s scripted showreel**, marked DEMO, that replays raw IRC lines through the real parser and hits every event: a first-timer, a mention, a Bits cheer at each tier, a sub, a 20-gift bomb, a raid, a mod signal and a deleted message.
2. **A "watch a live channel" option** using a big, always-live channel, so a judge can see real chat in seconds.
3. If the network fails, fall back to the showreel and say so on the back.

### Limits and day-one tests
- **Text is ASCII only.** Non-Latin names may draw as boxes, so fall back to the login name and strip emoji. *Test a non-ASCII name in both fonts.*
- **BUSY status may hide the app.** The API spec says an active BUSY session draws at priority 90; the app must draw at 90 or more to stay visible. *Test on day one.*
- **HTTP version.** Firmware 1.3.1 and 1.4.1 send HTTP/1.0, 1.5.1 sends HTTP/1.1. *Test robotty on 1.3.1.*
- **User content.** The catalog requires Google Play UGC rules: word filter, mods-only option, remove deleted messages, and a short privacy note linking robotty's policy.
- Latency: a few seconds behind live, which is fine for a desk display.

## 2. the author's idea: back = running chat, front = paid messages

| Part | Panel view |
|---|---|
| Split the screens by audience | **Right, unanimous.** The emulator shows both screens side by side, and "private feed for me, public moment for the camera" is a fresh use of the hardware. |
| Front shows paid events | **Right, but names and amounts only (6 of 6).** 12 to 14 characters can't carry a message, a 200-character Super Chat would take about 40 s to scroll, and paid text is the classic way slurs reach a broadcast (a streamer was suspended over a paid TTS slur). The designer would allow filtered text above a high tier as an option; nobody else would. |
| Front is dark between paid events | **Problem (4 of 6).** On a small stream it sits dark about 95% of the time and looks broken on camera. Needs a living idle screen. |
| Back shows the running chat | **Wrong as the default (5 of 6).** The streamer already has chat on a monitor. A 26x6 screen blurs at 200+ viewers, a paid message scrolls off in seconds, and in a hate raid it becomes a private hate feed. The designer keeps a running view, with pause and pin. |
| What the back should be | A **"needs you" queue**: paid messages with their full text, first-timers, mentions and mod signals, cleared one by one with OK. The small streamer's key finding: no existing tool tracks which messages are still unanswered. |

**Recommendation:** keep the split. Front = recognition and celebration, no viewer text. Back = the queue by default, with the running chat as a second page on the wheel for small channels that want it.

## 3. The panel

Six personas each researched real needs first (Reddit, tool docs, prior art), then ranked features. Reports: small streamer (Maya, 5 to 30 viewers), big streamer (Theo, 1.5k to 5k, simulcasts), moderator (Rin), viewer (Sam, pays Bits and gifts subs), contest judge, pixel designer (Ivo).

### Scores (1 to 5)

| | Small | Big | Mod | Viewer | Judge | Designer | Avg |
|---|---|---|---|---|---|---|---|
| Usefulness | 5 | 4 | 4 | 4 | 4 | 4 | 4.2 |
| Originality | 4 | 4 | 4 | 5 | 5 | 5 | 4.5 |
| UX | 4 | 3 | 3 | 4 | 3 | 4 | 3.5 |
| Aesthetics | 4 | 4 | 4 | 4 | 4 | 5 | 4.2 |
| Code quality | 3 | 3 | 3 | 3 | 3 | 3 | 3.0 |

UX rises to 4 for the big streamer and judge if the back becomes a queue and the demo plays first. Code quality is held back by the untested source and the size of the feature list.

### Feature support across the panel

| Feature | Who ranked it top 8 | Panel tag |
|---|---|---|
| Camera-safe front: name, amount, tier art, never viewer text | All 6 | MVP |
| Back "needs you" queue, OK marks handled | Small, big, viewer, judge, mod (filtered feed) | MVP |
| Tiered Bits and sub celebrations with sound and blink | Big, viewer, designer, judge, small | MVP |
| Gift-bomb grouping ("KAI x50 GIFTS", odometer count) | Big, viewer, designer, mod (rate limit) | MVP |
| Start = hold / panic: front goes calm, events queue, BUSY on | Big, small, mod, judge | MVP |
| Living idle front (chat rain, ON AIR, cozy pattern) | Designer, judge, small | MVP |
| Scripted demo showreel | Judge, designer (engineer too) | MVP |
| First-time chatter spotlight | Small, viewer (and in the queue for all) | MVP |
| Mod signal lane (`!tap muted`, `!tap wrap`) | Mod, big | MVP |
| Delete-aware hold-back and word filter | Mod, judge | MVP |
| "TY NAME" on the front when OK clears a paid event | Viewer (fits the queue everyone wants) | MVP |
| Minimum Bits threshold, set with the wheel | Big, viewer | MVP (setting) |
| End-of-stream recap | Small, big, judge | Stretch |
| Helper inbox / Streamer.bot source | Big (MVP), judge (stretch), engineer | MVP if time allows (the author's call) |
| `!bar` viewer wave via channel points | Small, viewer | Stretch, mod and judge say cut |
| Hype meter on the front's bottom row | Viewer, designer | Stretch |
| Raid / hate-raid surge mode | Mod | Stretch |
| Look-alike character folding in the filter | Mod | Stretch |

### Agreed "do not build"
- Viewer-typed text on the front, including a public `!bar` that reaches the strip.
- Text-to-speech, or a sound for every message.
- Ban or timeout actions from the bar.
- A top-supporter leaderboard (makes small supporters feel unseen).
- Emote images, and chatter name colours as text colour on the front.
- YouTube Super Chats on the front by default.

## 4. Recommended MVP (contest build)

**Setup:** one settings field, the Twitch channel name. Optional: your own name (for mentions), **show names on the front (on by default; off shows icon and amount only)**, data source (keyless or Streamer.bot inbox), minimum Bits for the front, mods-only mode, extra blocked words, sound on or off.

**Front (camera, 72x16):**
- **Idle:** "chat rain", where each message drops one pixel in a calm colour, so the camera sees the room is alive without any text. A small LIVE dot when chat is active.
- **Events:** an 8x8 icon at double size plus name and amount, coloured by tier, with a sound and a blink. Bits tiers follow Twitch's gem thresholds (1, 100, 1,000, 5,000, 10,000); hold time grows from about 4 s up to "until OK" for the top tier. Gift bombs are one card with a rolling counter. A "+N" badge shows queued events; the highest tier jumps the queue.
- **Thank-you:** when the streamer clears a paid event on the back, the front plays "TY NAME" with a heart.
- First-time chatter: a short "HI NAME" sprout.

**Back (owner, 160x80, about 26x6):**
- A status strip: channel, LIVE or DEMO, waiting count.
- The **needs-you queue**, oldest first: paid messages with full (filtered) text, first-timers, mentions, mod signals on top with their own chime. OK marks one handled, long OK clears all paid ones.
- Wheel: scroll the queue; turn past the end for a **running chat page** (paused while scrolled).

**Controls:** OK = handled / thank. Start = hold: the front goes to the idle pattern, sounds mute, events keep queuing, BUSY turns on; on release it shows "+23 while you focused". Back = exit (long Back = hide all user text on both screens).

**Safety:** word filter on names and text, drop messages deleted within a short hold-back window, ASCII fallback, privacy note.

**Demo:** the showreel plays on first launch and whenever no channel is set.

**Streamer.bot inbox (in the PR if time allows):** a Streamer.bot C# action that POSTs compact event files into the app's `in/` folder over the bar's storage API, plus a one-page setup recipe. It adds YouTube Super Chats (back only by default), tips, follows and Kick for streamers who already run Streamer.bot. Judges will only see the keyless mode and the demo, so it is built last and is the first thing cut if the schedule slips.

**Build order (about 5.5 days):** day-one tests (robotty on 1.3.1, fonts, BUSY priority) and source module, then parser and classifier, queue, front renderer, back renderer, settings, demo script, README and screenshots, then the Streamer.bot inbox (about 1 day). The engineer's part-by-part estimates are in [requirements.md](requirements.md).

**Kill switch:** if robotty fails over HTTP/1.0 or rate-limits us, ship the demo plus the helper inbox and lose the zero-setup edge.

## 5. Stretch goals, in order
1. **End-of-stream recap** on the back: new chatters, Bits, subs, anyone never answered.
2. A plain Python anonymous-IRC helper for streamers without Streamer.bot (writes to the same inbox).
3. **Hype meter** across the front's bottom row during Hype Trains or bursts.
4. **Raid surge mode:** on a raid or a spike in deletes, hide text, mute sounds and show "SURGE, mods active".
5. **`!bar` wave via a channel point reward**, as a heart only (no text), with a cooldown. The mod and judge would cut it; keep it last.

## 6. Decisions (the author, 2026-11-30)
- **Back screen:** queue-first, with the running chat as a second page on the wheel. Agreed.
- **Names on the front:** a settings toggle, on by default. With it off, the front shows the icon, tier and amount only.
- **Streamer.bot inbox:** include it in the contest PR if time allows. It is built after the keyless MVP and cut first if the schedule slips.

## 7. Name (panel vote, 2026-11-30)

**Recommendation: keep "Chat Tap".** It won outright: first on 4 of 6 ballots (a majority in the first round of instant runoff) and the most Borda points. Alternatives if the author wants a change: **Stage Door** and **Name in Lights**.

**How it was run.** 20 candidates were written to fit the final concept (naming-candidates.md). A clash check (naming-clashes.md) looked at catalog app names, Twitch and YouTube features, streaming tools and obvious brands. It is a web check, not a legal trademark search. Five names were dropped for major clashes: Backstage (Spotify's developer portal), Stagehand (Browserbase's AI framework), Spotlight (Apple, and widely used by Twitch and Streamlabs), Applause (YouTube's old name for Super Thanks, and a large testing company) and Green Room (Spotify's former live-audio app). "Marquee" was already taken in the catalog. The same six personas then ranked the other 15 .

| Rank | Name | Borda | 1st-place votes | Clash check | Panel view |
|---|---|---|---|---|---|
| 1 | **Chat Tap** | 80 | 4 (small streamer, mod, judge, designer) | Clear | Says "chat" on the catalog card, easy to say on stream, and a tap on the shoulder is calm and fits BUSY. Fits on one LED line (8 characters, about 47 px) with an 8x8 icon. Weakness: it sounds like "chat on a screen" and undersells the supporter thank-you (big streamer, viewer). |
| 2 | **Stage Door** | 77 | 0 (but 2nd on 5 of 6 ballots) | Minor (a small theatre-fan app) | The best fit for the two-sided design: the front is the stage the camera sees, the back is the door where fans wait to be noticed. Weakness: never says chat or Twitch, so the subtitle has to explain it. |
| 3 | Chat Bell | 63 | 0 | Clear | Instantly clear and an easy icon, but "bell" suggests a ding per message, and it sits close to Ticket Bell in the catalog. |
| 3 | **Name in Lights** | 62 | 2 (big streamer, viewer) | Clear | The line a streamer would say on air ("drop a sub, get your name in lights") and exactly why supporters pay. Weaknesses: the moderator vetoed it for making viewer names on camera the headline, and at 14 characters it needs two LED lines. |
| 5 | Thank Bar | 62 | 0 | Clear | Clear and nods to BUSY Bar, but only covers the thank-you. |

The rest, in order: Front Row, On Deck, Heard, Seen, Encore, Kudos, Tap In, Callout, Hype Light, Shout Bar.

**Vetoes:** Hype Light (5 of 6: reads as an official Twitch "Hype" product and is off-brand for a calm device), Shout Bar (4: reads as Twitch's /shoutout feature), Callout (3: means public drama on Twitch), Name in Lights (1, the moderator).

**Suggested use:** name "Chat Tap" with a subtitle that carries the supporter side, for example "Thank your supporters on camera, never miss a chatter". If the author prefers a name that leads with the supporter moment, Stage Door is the safest swap; Name in Lights is the most fun but conflicts with the names-off toggle and the moderator's concern.
