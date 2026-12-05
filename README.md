# Chat Tap

**For Twitch streamers: thank your supporters on camera, never miss a chatter.** Chat Tap turns the [BUSY Bar](https://busy.app) into a Twitch companion for streamers. The colourful front display faces your webcam and celebrates every cheer, sub, gift bomb and raid with the supporter's name and pixel art. The back display faces you and keeps a "needs you" queue of paid messages, first-time chatters, mentions and mod signals, so nothing scrolls past unanswered. Press the wheel to mark one done, and the front says "THANK YOU" to that supporter, on camera.

No account, no helper app, no API key: type your channel name and it works. With no channel set it plays a scripted demo, so you can try everything straight away.

![Chat Tap in BUSY Bar Emulator: a 1,000 Bits cheer on the front, the needs-you queue on the back, a thank-you card after OK, then a 20-gift bomb](assets/demo.gif)

*Recorded in BUSY Bar Emulator in real time, demo mode: a 1,000 Bits cheer, the wheel pressed to work through the queue (a "THANK YOU" card for the supporter), then a 20-gift bomb.*

## Why

- **The camera sees the thank-you.** A supporter's name and amount light up on your desk in the colour of their tier, the moment it happens. Viewers see it on stream.
- **The queue catches what chat buries.** A cheer's message, a first-timer's hello or a question for you is gone from chat in seconds. On the back it waits until you press OK.
- **End credits.** When the stream ends, everyone who supported it rolls across the front like a film's credits: their art, their name and the biggest thing they did, then "THANKS FOR WATCHING". Hold the wheel down (with no supporter left to thank), or let Streamer.bot's Stream Offline start it. The demo ends with them too.
- **Safe on camera by design.** The front never shows text a viewer typed: only names, amounts and art. Names go through a word filter. Deleted messages and timed-out users disappear from both screens.
- **Calm, not noisy.** One soft chime per supporter, none per message. Start puts it in focus mode when you need to concentrate.

## Screenshots

Front display (72x16, faces the camera, shown at 8x):

| | |
| --- | --- |
| ![10,000 Bits: a red gem, GOLDENGOOSE, 10,000 BITS, with a red border](assets/front-cheer-10000.png) | Top tier: 10,000 Bits, held until you press OK |
| ![A 20-gift bomb: a gift box, KINDKAI, x20 GIFTS](assets/front-gift-bomb.png) | A gift bomb is one card with a rolling count, not twenty |
| ![1,000 Bits: a teal gem, LUNATIC_LAMP, 1,000 BITS](assets/front-cheer-1000.png) | Bits tiers follow Twitch's gem colours |
| ![THANK YOU SPARKFAN with a pink heart](assets/front-thank-you.png) | After you press OK on a paid item |
| ![A raid: a rocket, COZYCASTLE, RAID 250](assets/front-raid.png) | Raids |
| ![A new sub: a star, BRAMBLEBEE, NEW SUB](assets/front-new-sub.png) | Subs and resubs (months) |
| ![HELLO NEWBIENELL with a sprout](assets/front-first-timer.png) | A first-time chatter gets a quick hello |
| ![Chat rain: coloured pixels falling and piling up, DEMO in the corner](assets/front-chat-rain.png) | Between moments, each chat message drops a pixel in the chatter's colour |
| ![Facing me: a chat bubble, YOU MOSSY., +2, and the message scrolling](assets/front-facing-me.png) | "Facing me" placement: the queue on the front, for a bar that is off camera |

Back display (160x80, faces you, shown at 4x; the right 12 px are the BUSY Bar's status bar):

| | |
| --- | --- |
| ![The needs-you queue: a new sub from BrambleBee, then a 100 Bits cheer and a highlighted message](assets/back-queue.png) | The needs-you queue, oldest first, mod signals on top |
| ![The running chat page: names and messages, PAUSED +1](assets/back-chat.png) | Turn past the queue for the running chat (pauses while you scroll back) |
| ![Private mode: every message shows as (hidden)](assets/back-private.png) | Private mode hides every viewer's text on both screens |

## Controls

| Control | What it does |
| --- | --- |
| Wheel press (OK) | Mark the selected item done. On a cheer, sub, gift or raid the front says "THANK YOU, NAME" |
| Wheel press, long | Mark every paid item done, with one "TY ALL" on the front. With none left, roll the end credits (a press stops them) |
| Wheel turn | Move through the queue; past the end, the running chat (turn back to return) |
| Start | Focus: the front goes calm and the chimes stop, the queue keeps filling. Press again to see "+N while away" |
| Start, long press | Private: hide all viewer text on both screens (press again to show it) |
| Back | Exit |

## Setup

New to this? The plain-language guide is [docs/getting-started.md](docs/getting-started.md).

Open the app's settings on the BUSY Bar or in its web interface:

- **Twitch channel**: your channel name (or its URL). Empty plays the demo.
- **Card animations**: *Hype* (default): a build-up that grows with the tier, the supporter's name alone and big first, the amount counting up, sparks, and a clean exit. The effects are animation files the bar plays itself at 25 frames a second (`tools/make-anims.py` makes them). *Still*: cards cut in and out with no motion, for cameras that blow out moving LEDs or streamers who want calm.
- **Front display faces**: *the camera* (default) or *me*. See [Where to put the bar](#where-to-put-the-bar).
- **Chat source**: *Twitch, no account needed* (default), *Streamer.bot inbox* (see below) or *Demo showreel*.
- **Your name for mentions**: messages naming you go to the queue. Empty uses the channel name.
- **Show supporter names on the front**: on by default. Off shows only the icon, the tier colour and the amount.
- **Say hi to first-time chatters on the front**: on by default.
- **Smallest cheer shown on the front**: in Bits. Smaller cheers still reach the queue.
- **Show message text from**: everyone, subs/VIPs/mods only, or mods only. Other text shows as "(hidden)".
- **Extra blocked words**: comma separated, added to the built-in filter.
- **Sounds**: the chimes.

The bar needs Wi-Fi for Twitch chat. Chat arrives a few seconds behind live, which is fine for a desk display.

## Where to put the bar

**On camera** (the default): the bar sits in the webcam's view, the front facing the camera and the back facing you. Viewers see the celebrations; you read the queue on the back.

**Facing me**: if there is little room between you and your monitor, the back can be awkward to read. Set *Front display faces* to *me* and put the bar where you can see the front, off camera. Between the celebrations the front then shows the selected queue item: an icon, a short tag (`YOU`, `MOD`, `NEW`, `1.5K` Bits, `14M` resub, `x20` gifts), the name, the message scrolling, and how many more are waiting. The wheel moves through the queue as before. Private mode and focus still apply.

**Mirror the back screen on your monitor** (optional): the BUSY Bar's own local API can return what is on its screens. `tools/mirror.py` shows the back screen large in a browser window you can keep next to OBS. It needs Python 3 and nothing else, and runs on a computer on the same network as the bar:

```sh
python3 tools/mirror.py --bar 192.168.1.50          # the bar's address
python3 tools/mirror.py --bar 192.168.1.50 --token <password>   # if the bar's API is locked
```

It asks the bar for the screen about once a second while the page is open, and nothing leaves your network. (A web page can't read the bar directly, because the bar doesn't accept requests from other sites; the script passes the screen along.) It shows the front too, from a link under the picture. Tested with BUSY Bar Emulator on firmware 1.5.1.

## What counts as a supporter

| Event | Front card | Tiers (colour) |
| --- | --- | --- |
| Bits cheer | Gem, name, amount | 1, 100, 1,000, 5,000, 10,000 Bits (grey, purple, teal, blue, red) |
| Sub, resub | Star, name, "NEW SUB" or months | Prime and tier 1, tier 2, tier 3 |
| Gifted subs | Gift box, gifter, rolling count | 1, 5, 10, 20, 50 gifts |
| Raid | Rocket, raider, viewers | 1, 10, 50, 200, 1,000 viewers |
| First-time chatter | Sprout, "HELLO NAME" | |

Bigger tiers hold longer (4 s up to 10 s) and get more effects: a longer build-up, a flash, a burst of sparks, a marching border, a colour sweep. The top tier stays until you press OK (15 s at most). When several arrive together they wait their turn, the biggest first, with a "+N" badge. Gifts from one gifter within 10 seconds join one card.

## How it gets chat with no account

The bar polls [recent-messages.robotty.de](https://recent-messages.robotty.de/), a free public service that keeps recent Twitch chat for any channel, every 5 seconds, asking only for lines it has not seen. The first request for a channel makes the service join it, so the first few seconds show "JOINING". On very busy channels (more than about 8 messages a second) each request returns only the newest 40 lines, so some lines, paid ones included, can be missed; the app then asks every 4 seconds instead of 5. It is made for small and mid-size channels; big ones are best effort, and the Streamer.bot inbox has no such limit. History from before the app started fills the running chat but is never celebrated. If the service cannot be reached, the bar backs off (5, 10, 30, then 60 seconds) and says OFFLINE. A channel owner can opt their channel out of the service, and the app says so.

Thanks to the service's maintainers for running it.

## Streamer.bot inbox (optional)

Streamers who already run [Streamer.bot](https://streamer.bot) can feed Chat Tap from it instead, with no delay. A small C# action posts each event to the bar's storage API, and Chat Tap reads it. This needs firmware 1.4.1 or later. Setup: [docs/streamerbot.md](docs/streamerbot.md). The line format is open, so any script can feed it too: [docs/inbox-format.md](docs/inbox-format.md).

## Privacy

Chat Tap sends one thing off the bar: the channel name, in its request to recent-messages.robotty.de (run in Germany; see its [privacy policy](https://recent-messages.robotty.de/privacy)). Chat is public, and the app keeps only the last 40 lines and the queue in memory; nothing is stored or sent anywhere else. With the Streamer.bot inbox, nothing leaves your network.

## Build and test

The project was made with BUSY Bar Emulator and runs in it with no device:

```sh
npm install
npm run typecheck
npm test              # 142 unit tests (Node 22+): parser, filter, queue, poller, inbox, views, animations, credits
npm run build         # dist/io.github.shjmy.chattap.tgz
```

Tested in BUSY Bar Emulator on firmware 1.3.1, 1.4.1 and 1.5.1, with a live channel, the demo and the inbox.

Layout:

- `src/core/`: pure logic. `irc.ts` and `classify.ts` turn raw Twitch IRC lines into events, `filter.ts` and `text.ts` keep text safe, `model.ts` is the queue and the front's card order, `poller.ts` and `inbox.ts` are the two sources, `demo.ts` the scripted showreel.
- `src/views/`: pure functions from state to display elements: `front.ts`, `back.ts`, `rain.ts`, `icons.ts` (pixel art as XPM).
- `src/app/`: the parts that talk to the bar: the main loop, requests, input.
- `docs/`: the plan, the platform research and every decision made during the build ([docs/decisions.md](docs/decisions.md)).
- `tools/make-sounds.py`: makes the chimes. `tools/mirror.py`: the optional screen mirror.

## Ideas for later

- **A companion app** on the desktop or phone with the queue and buttons (mark done, focus, private), instead of a picture of the screen. The bar can only make outgoing requests, so today this would mean the app writing its queue to the bar's storage on every change, which wears the flash and slows the bar. Worth doing if BUSY adds a lighter way for apps to share state, or an official screen mirror for the back display.
- Tips, Super Chats, follows and memberships from the Streamer.bot inbox (they are read, not shown yet).

## AI usage

Chat Tap is AI-generated code, made through an AI workflow I designed and ran: a planning stage with a panel of AI personas (a small streamer, a big streamer, a moderator, a viewer, a contest judge and a pixel designer) that critiqued the idea, then a build split across Claude Code agents that checked each part in BUSY Bar Emulator. I chose the idea and directed each stage, and made the product calls: the screen split, names on the front, the licence. Claude Code (Anthropic) wrote the code, tests, docs, pixel art, chimes and screenshots. Every decision made during the build is logged in [docs/decisions.md](docs/decisions.md).

## License

[MIT](LICENSE)
