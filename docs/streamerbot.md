# Chat Tap with Streamer.bot

Send cheers, subs, gifts, raids, follows, tips and YouTube Super Chats from Streamer.bot to Chat Tap. Needs BUSY Bar
firmware 1.4.1 or later, and Chat Tap's data source set to **Streamer.bot inbox**.

## 1. Make the action

1. In Streamer.bot: **Actions**, right-click, **Add**, name it `Chat Tap`.
2. In its sub-actions: right-click, **Core > C# > Execute C# Code**.
3. Paste the whole of [`streamerbot/ChatTapInbox.cs`](../streamerbot/ChatTapInbox.cs), click **Compile**
   (it should say "Compiled successfully"), then **Save and Compile**.

## 2. Set the bar's address

Under **Variables > Global Variables**, add (persisted):

| Name | Value |
|---|---|
| `chatTapBar` | `10.0.4.20` over USB (the default if unset), the bar's Wi-Fi IP, or `127.0.0.1:8640` for the emulator |
| `chatTapToken` | Only over Wi-Fi: the HTTP API password set in the bar's web interface |

## 3. Attach triggers

On the `Chat Tap` action's **Triggers** pane, right-click **Add** for each event you want:

- Twitch: Cheer, Subscription, Resubscription, Gift Subscription, Gift Bomb, Raid, Follow, (Chat Message for the
  running chat; skip it if you use the keyless Twitch source. Each message is one file and the bar reads about four
  a second, so on a very busy chat leave it off and let the inbox carry only the events)
- YouTube: Super Chat, Super Sticker, New Sponsor, Membership Milestone, (Message)
- Tips: Streamlabs Donation, StreamElements Tip, Ko-fi Donation
- End credits: Twitch **Stream Offline** (or YouTube's broadcast ended). When the stream ends, Chat Tap rolls
  everyone who supported it across the front. If your trigger isn't picked up, set `chatTapKind` = `end` as below.

The action works out the kind from the trigger. To force one (say, a custom trigger), put a **Core > Arguments > Set
Argument** sub-action `chatTapKind` = `tip` (or `cheer`, `sub`, ...) before the C# one.

Use **Test Trigger** on any trigger: Chat Tap shows the event within about 2 s. The Streamer.bot log says
`ChatTap: bar answered 403` if the bar's firmware is too old, or a timeout if the address is wrong.

## Test without Streamer.bot (emulator)

With the emulator running and Chat Tap started in it:

```sh
curl -X POST "http://127.0.0.1:8640/api/storage/mkdir?path=/ext/apps_data/js_apps/io.github.shjmy.chattap/in"
printf 'v1|cheer|tw|t1|pixelfan|PixelFan|1000||cheer1000 nice\n' |
  curl -X POST --data-binary @- \
  "http://127.0.0.1:8640/api/storage/write?path=/ext/apps_data/js_apps/io.github.shjmy.chattap/in/$(date +%s)000.txt"
```

On a real bar over USB, use `http://10.0.4.20` instead; over Wi-Fi add `-H "X-API-Token: <password>"`.
The line format is in [inbox-format.md](inbox-format.md).
