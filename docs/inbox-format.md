# Chat Tap inbox format (v1)

Any feeder (the Streamer.bot action, a script, `curl`) can send events to Chat Tap by writing small text files into
the app's inbox folder over the BUSY Bar's storage API. Firmware 1.4.1 or later.

## Where files go

```
POST http://<bar>/api/storage/write?path=/ext/apps_data/js_apps/io.github.shjmy.chattap/in/<name>.txt
Content-Type: application/octet-stream
X-API-Token: <password>        (Wi-Fi only; USB at 10.0.4.20 and the emulator need none)
```

- `<name>`: `<unix-ms>` or `<unix-ms>_<n>`, characters `[A-Za-z0-9._-]` only, ending in `.txt`. The app takes the
  file with the smallest leading number first.
- One event (or a small batch) per file. Never append to a file the app may be reading: write a new one.
- If the write fails because `in/` does not exist, `POST .../api/storage/mkdir?path=/ext/apps_data/js_apps/io.github.shjmy.chattap/in` first.
- The app checks every 2 s, reads one file, removes it. Files over 8 KB are removed unread. Files already waiting when
  the app starts are treated as history: they reach the running chat but are never celebrated.

## Lines

UTF-8, one event per line (`\n`, `\r\n` accepted). Blank lines and lines starting with `#` are ignored. At most 50
lines per file are read; a line over 2000 characters, an unknown kind, a non-number amount or fewer than 9 fields is
skipped.

```
v1|<kind>|<platform>|<id>|<login>|<display>|<amount>|<unit>|<text>
```

| Field | Meaning |
|---|---|
| `kind` | `chat`, `cheer`, `sub`, `gift`, `raid`, `tip`, `follow`, `superchat`, `member`, `end` |
| `platform` | `tw` (default when empty), `yt`, `kick`, `tt`, anything else = other |
| `id` | Unique event id (Twitch msg-id or anything); empty = the app makes one. `[A-Za-z0-9_.:-]`, 64 max. |
| `login` | Account name; lower-cased, kept to `[a-z0-9_]`, 25 max. Empty = taken from `display`. |
| `display` | Name to show. Used only if it is printable ASCII, else the login is shown. 25 max. |
| `amount` | Whole number, empty = 0. Meaning per kind below. |
| `unit` | Sub plan, currency or membership level, per kind below. |
| `text` | Message, last field. 300 characters max. Control characters become spaces. |

| Kind | `amount` | `unit` | `text` |
|---|---|---|---|
| `chat` | 0 | | the message |
| `cheer` | Bits (1 or more) | | the cheer message |
| `sub` | cumulative months (1 = new) | `prime`, `t1`, `t2`, `t3` (also `1000`/`2000`/`3000`, `tier 2`) | resub message |
| `gift` | number of gifted subs | plan as for `sub` | |
| `raid` | viewers | | |
| `tip` | amount in minor units (cents) | ISO currency, `USD` | tip message |
| `superchat` | amount in minor units (cents) | ISO currency | message (platform defaults to `yt`) |
| `follow` | 0 | | |
| `member` | months | level name | message (platform defaults to `yt`) |
| `end` | 0 | | (the stream ended: Chat Tap rolls the end credits) |

## Escapes

Inside any field: `\p` = `|`, `\n` = newline, `\r` = carriage return, `\\` = backslash. A feeder escapes backslash
first. (Using `\p` rather than `\|` means a reader can split on `|` directly.) A stray unescaped `|` in the last
field is kept as part of the text.

## Examples

```
v1|cheer|tw|c1|pixelfan|PixelFan|500||GG cheer500
v1|sub|tw||lunamoth|LunaMoth|14|t1|14 months\pstill here
v1|gift|tw||ananonymousgifter|Anonymous|10|t1|
v1|raid|tw||boxcat|BoxCat|250||
v1|tip|other||kindperson|KindPerson|500|USD|Thanks for the stream!
v1|superchat|yt||yt_viewer|YT Viewer|1999|EUR|Hello from YouTube
v1|follow|tw||newbie42|Newbie42|0||
v1|member|yt||yt_member|YT Member|3|Gold|
v1|end|tw||||0||
```

## How the app maps them

`chat`, `cheer`, `sub`, `gift` and `raid` become the shared `ChatEvent`s (`src/core/types.ts`), tagged with their
platform. `tip` and `superchat` become an `InboxTip` (cents + currency), `follow` an `InboxFollow` and `member` an
`InboxMember`, defined in `src/core/inbox.ts` until the shared types gain those kinds. `end` rolls the end credits
(a file that was already waiting when the app started does not).
