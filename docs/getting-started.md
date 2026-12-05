# Get started with Chat Tap

Chat Tap turns your BUSY Bar into a little helper for your Twitch stream.

- **The front** (the colourful side) faces your webcam. When someone cheers Bits, subscribes, gifts subs or raids, it shows their name and a picture in a bright colour, so your viewers see you being thanked live.
- **The back** (the grey side) faces you. It keeps a short list of things that need you: paid messages, people chatting for the first time, messages that mention your name, and notes from your mods. Nothing scrolls away until you say so.

You don't need a Twitch login, an API key or any extra program. You only need your channel name and Wi-Fi.

![The front: a 1,000 Bits cheer from LUNATIC_LAMP](../assets/front-cheer-1000.png)

## 1. Install it

1. Make sure your BUSY Bar is connected to Wi-Fi.
2. Find **Chat Tap** in the BUSY Bar app catalog and install it.
3. Start Chat Tap on the bar.

With no channel set, it plays a **demo**: made-up cheers, subs and raids, so you can see what it does straight away. "DEMO" shows in the corner of the front.

## 2. Type your channel name

Open Chat Tap's settings, on the bar itself or in the bar's web page, and type your **Twitch channel** name in the first box. For example, if your channel is `twitch.tv/mossy_streams`, type `mossy_streams`. Pasting the whole link works too.

Start Chat Tap again. For a few seconds the top of the back says **JOINING**, then **LIVE**, and your chat starts to appear. Chat shows up a few seconds behind live, which is normal.

That's the only setting you need. The others are optional:

| Setting | What it does |
| --- | --- |
| Card animations | **Hype** (the default) is big and lively. **Still** has no movement, if your camera doesn't like flashing lights or you want calm. |
| Front display faces | **The camera** (the default) or **me**. See the next step. |
| Chat source | Leave it on **Twitch, no account needed**. The other choices are the Streamer.bot connection (for advanced users) and the demo. |
| Your name for mentions | Messages with this name go to your list. If it's empty, your channel name is used. |
| Show supporter names on the front | Turn it off to show only the picture and the amount. |
| Say hi to first-time chatters | Shows "HELLO" and their name on the front. |
| Smallest cheer shown on the front | Smaller cheers still go to your list, just not on camera. |
| Show message text from | Choose whose messages you can read on the back: everyone, subs, VIPs and mods, or mods only. |
| Extra blocked words | Words you never want to see, separated by commas. |
| Sounds | The soft chimes when someone supports you. |

## 3. Put the bar on your desk

**Usual way:** put the bar where your webcam can see it, with the colourful front facing the camera and the grey back facing you.

**If the back is hard to read** (for example, your monitor is right in front of you), set **Front display faces** to **me** and put the bar where *you* can see the colourful side, off camera. The front then shows your list too, between the celebrations.

![Facing me: the front shows a message from your list](../assets/front-facing-me.png)

## 4. Use it while you stream

| Do this | What happens |
| --- | --- |
| **Press the wheel** | Marks the item you're on as done. If it was a cheer, sub, gift or raid, the front shows **THANK YOU** and their name, on camera. |
| **Hold the wheel down** | Marks every supporter as done at once, with one **TY ALL** on the front. Hold it again at the end of your stream to roll the **end credits**: everyone who supported you scrolls past, like at the end of a film. Press the wheel to stop them. |
| **Turn the wheel** | Moves through your list. Keep turning past the end to read the running chat. Turn back to return. |
| **Press Start** | Focus mode: the front goes calm and the chimes stop, but your list keeps filling. Press again to see what came in. |
| **Hold Start down** | Private mode: hides everyone's messages on both sides. Hold again to show them. |
| **Press Back** | Closes Chat Tap. |

The biggest moments (like 10,000 Bits) stay on the front until you press the wheel.

![The back: your list of things that need you](../assets/back-queue.png)

**Tip for mods:** your mods can type `!tap` and a short note in chat (for example `!tap check the donation goal`) to send it straight to your list.

## Is it safe to show on camera?

Yes, that's how it's designed:

- The front never shows anything a viewer typed. It only shows names, amounts and pictures.
- Names go through a bad-word filter, and you can add your own words.
- If a message is deleted or a user is timed out, it disappears from both sides.
- Private mode hides all messages with one long press.

## If something isn't working

- **It only shows the demo.** Check that the channel name is typed in the settings, then start Chat Tap again.
- **The back says OFFLINE.** The bar can't reach the chat service. Check the bar's Wi-Fi; Chat Tap keeps trying on its own. If the Wi-Fi is fine, the channel owner may have turned off the free chat service Chat Tap uses, and then it can't read that channel.
- **It says JOINING for a long time.** That's normal for the first few seconds. If it stays, check the channel name is spelled correctly.
- **A cheer or sub didn't show up.** Chat Tap only shows what happens while it's running, not things from before you started it. On very busy channels a few messages can be missed.
- **The colours flash too much on camera.** Set **Card animations** to **Still**.
- **No sound.** Check that **Sounds** is on in the settings.

## What it can't do (yet)

Chat Tap can't show Twitch follows, channel point rewards (they appear as normal chat), tips from Streamlabs, StreamElements or Ko-fi, or YouTube Super Chats. Showing tips and follows is planned. Streamers who already use Streamer.bot can connect it to add YouTube and Kick chat; that setup is more technical, see [the Streamer.bot setup](streamerbot.md).

## Privacy

The only thing Chat Tap sends anywhere is your channel name, to a free public service that reads Twitch chat. Your chat isn't stored. Chat Tap only keeps the last few lines in memory while it runs.
