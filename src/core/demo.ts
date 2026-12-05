// The judges' showreel: about 80 s of raw IRC lines, then the end credits, for a made-up channel, fed through the real
// parser and classifier, then looped. Lines carry no timestamps or ids: demoLine() stamps
// rm-received-ts and a per-loop id at play time. Pure: the app owns the timer.
//
// Blocked word: the demo uses the "extra blocked words" path. DEMO_BLOCKED_WORDS holds a harmless
// made-up word that the app adds to the filter while the demo plays, so the built-in list stays
// real slurs only and the setting is shown working.

export const DEMO_CHANNEL = "chattapdemo";

/** Extra blocked words the app adds to the filter while the demo plays. */
export const DEMO_BLOCKED_WORDS: readonly string[] = ["frak"];

/** Length of one pass of the script; the app starts the next pass after this. */
export const DEMO_LOOP_MS = 110000;
/**
 * The show ends here: the end credits are queued and roll once the last card (the 10,000 Bits, held up to 15 s)
 * has played. The next pass starts after them with a new audience.
 */
export const DEMO_CREDITS_AT_MS = 72000;

export interface DemoStep {
  /** When to play this line, ms from the start of the pass. */
  readonly afterMs: number;
  /** Raw IRC line without rm-received-ts (and usually without id). */
  readonly line: string;
}

const CH = " #" + DEMO_CHANNEL + " :";

/** A chat line from `login`. `tags` are extra tags, each ending in ";". */
function say(login: string, display: string, color: string, tags: string, text: string): string {
  return `@${tags}color=${color};display-name=${display} :${login}!${login}@tmi PRIVMSG${CH}${text}`;
}

/** A USERNOTICE from `login` with the given tags (no trailing ";"). */
function notice(login: string, display: string, tags: string, text = ""): string {
  const trailing = text === "" ? " #" + DEMO_CHANNEL : CH + text;
  return `@login=${login};display-name=${display};${tags} :tmi.twitch.tv USERNOTICE${trailing}`;
}

// The regular chatters. One display name is not ASCII, to show the login fallback.
const CHATTERS: readonly (readonly [string, string, string])[] = [
  ["pixelpanda", "PixelPanda", "#FF7F50"],
  ["quietfox", "QuietFox", "#9ACD32"],
  ["zoe_plays", "Zoë", "#1E90FF"],
  ["mossbyte", "MossByte", ""],
  ["lunatic_lamp", "Lunatic_Lamp", "#DAA520"],
  ["tinkerbot", "TinkerBot", "#8A2BE2"],
];

const SMALL_TALK: readonly string[] = [
  "hello chat",
  "gg",
  "that jump though",
  "LUL",
  "what game is this?",
  "the music slaps",
  "hi from Finland",
  "o7",
  "nice one 😀",
  "lets gooo",
  "KEKW",
  "clean run so far",
  "how long have you been streaming?",
  "POGGERS",
  "i would have died there",
  "chat is cozy today",
];

function buildScript(): DemoStep[] {
  const steps: DemoStep[] = [];
  const add = (seconds: number, line: string): void => {
    steps.push({ afterMs: Math.round(seconds * 1000), line });
  };

  // Steady small chat, about one line every 1.7 s.
  for (let n = 0, t = 0.5; t < 79; n++, t += 1.3 + (n % 3) * 0.4) {
    const c = CHATTERS[n % CHATTERS.length];
    add(t, say(c[0], c[1], c[2], "", SMALL_TALK[n % SMALL_TALK.length]));
  }

  // The scripted moments, spaced so each front card gets its time.
  add(2, say("newbie_nell", "NewbieNell", "#00CED1", "first-msg=1;", "hi! first time here, love the bar"));
  add(3, say("sparkfan", "SparkFan", "#FF69B4", "bits=1;", "Cheer1 hello"));
  add(6, say("quietfox", "QuietFox", "#9ACD32", "", "@chattapdemo how did you make that overlay?"));
  add(8, notice("bramblebee", "BrambleBee", "msg-id=sub;msg-param-cumulative-months=1;msg-param-sub-plan=1000"));
  add(11, say("mod_maple", "Mod_Maple", "#2E8B57", "badges=moderator/1;mod=1;", "!tap mic is muted"));
  add(14.5, say("pixelpanda", "PixelPanda", "#FF7F50", "bits=100;", "Cheer100 for the snacks"));
  add(17, say("grumpy_gus", "GrumpyGus", "", "", "what the frak, this boss again"));
  add(19, say("glowworm", "GlowWorm", "#ADFF2F", "msg-id=highlighted-message;", "highlighting this: you got this!"));
  add(21, notice("oakleaf", "OakLeaf",
    "msg-id=resub;msg-param-cumulative-months=14;msg-param-sub-plan=Prime;badges=subscriber/12",
    "14 months already, thanks for the chill streams"));
  // A message that a mod deletes a second later. Its id is fixed so CLEARMSG can target it.
  add(23, "@id=demo-spam-{loop};" + say("spam_sam", "Spam_Sam", "", "", "click my profile for free stuff").slice(1));
  add(24, "@login=spam_sam;target-msg-id=demo-spam-{loop} :tmi.twitch.tv CLEARMSG" + CH + "click my profile for free stuff");
  add(27.5, say("lunatic_lamp", "Lunatic_Lamp", "#DAA520", "bits=1000;badges=subscriber/6;", "Cheer1000 big fan"));

  // A 20-gift bomb: one submysterygift, then the 20 per-recipient lines sharing its id.
  const bomb = "msg-param-community-gift-id=demobomb{loop};msg-param-sub-plan=1000";
  add(36, notice("kindkai", "KindKai", "msg-id=submysterygift;msg-param-mass-gift-count=20;" + bomb));
  for (let i = 0; i < 20; i++) {
    add(36.3 + i * 0.1, notice("kindkai", "KindKai",
      `msg-id=subgift;msg-param-recipient-user-name=viewer${i + 1};` + bomb));
  }

  add(46.5, say("tinkerbot", "TinkerBot", "#8A2BE2", "bits=5000;badges=vip/1;", "Cheer5000 for the new mic"));
  add(57, notice("cozycastle", "CozyCastle",
    "msg-id=raid;msg-param-login=cozycastle;msg-param-displayName=CozyCastle;msg-param-viewerCount=250"));
  add(58, say("cozycastle", "CozyCastle", "#4169E1", "", "raid hype! hello from the castle"));
  add(67.5, say("goldengoose", "GoldenGoose", "#FFD700", "bits=10000;", "Cheer10000 you earned it"));

  steps.sort((a, b) => a.afterMs - b.afterMs);
  return steps;
}

/** The script, sorted by afterMs. */
export const DEMO_SCRIPT: readonly DemoStep[] = buildScript();

/**
 * The raw line for step `index`, ready for classify(): stamps rm-received-ts = now, gives it an id
 * unique to this pass (unless it has a fixed one), and fills in the pass number for the bomb and
 * the deleted message.
 */
export function demoLine(index: number, now: number, loop = 0): string {
  let line = DEMO_SCRIPT[index].line;
  while (line.indexOf("{loop}") >= 0) line = line.replace("{loop}", String(loop));
  const id = line.indexOf("@id=") === 0 ? "" : `id=demo-${loop}-${index};`;
  return `@rm-received-ts=${now};${id}${line.slice(1)}`;
}
