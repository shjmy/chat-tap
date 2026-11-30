// Parse one raw Twitch IRC line: "@tags :prefix COMMAND #channel :trailing".
// Pure and cheap: indexOf/slice only, tags are looked up on demand instead of building a map,
// because the bar's heap is small and most tags of a line are never read.

export interface IrcLine {
  /** Upper-case IRC command, e.g. "PRIVMSG", "USERNOTICE", "CLEARCHAT". */
  readonly command: string;
  /** Channel without the "#", "" when the line has none. */
  readonly channel: string;
  /**
   * The sender's login: the nick of a "nick!user@host" prefix. For CLEARCHAT it is the
   * timed-out user from the trailing part. "" when there is none (server lines such as USERNOTICE).
   */
  readonly login: string;
  /** The text after " :" (or a last parameter given without ":"), "" when absent. */
  readonly trailing: string;
  /** A tag's unescaped value, "" for a tag present without a value, null when the tag is absent. */
  tag(name: string): string | null;
}

class ParsedLine implements IrcLine {
  readonly command: string;
  readonly channel: string;
  readonly login: string;
  readonly trailing: string;
  /** The raw tag section without the leading "@", "" when the line has no tags. */
  private readonly tags: string;

  constructor(tags: string, command: string, channel: string, login: string, trailing: string) {
    this.tags = tags;
    this.command = command;
    this.channel = channel;
    this.login = login;
    this.trailing = trailing;
  }

  tag(name: string): string | null {
    const tags = this.tags;
    let from = 0;
    while (from < tags.length) {
      const at = tags.indexOf(name, from);
      if (at < 0) return null;
      const end = at + name.length;
      // A whole key: starts the section or follows ";", and is followed by "=", ";" or the end.
      const startsKey = at === 0 || tags.charCodeAt(at - 1) === 59; /* ; */
      const next = end < tags.length ? tags.charCodeAt(end) : 59;
      if (startsKey && (next === 61 /* = */ || next === 59)) {
        if (next === 59) return "";
        let stop = tags.indexOf(";", end + 1);
        if (stop < 0) stop = tags.length;
        return unescapeTag(tags.slice(end + 1, stop));
      }
      from = end;
    }
    return null;
  }
}

/** Undo IRCv3 tag escaping: \s space, \: semicolon, \\ backslash, \r CR, \n LF; other "\x" become "x". */
export function unescapeTag(value: string): string {
  if (value.indexOf("\\") < 0) return value;
  let out = "";
  for (let i = 0; i < value.length; i++) {
    const c = value[i];
    if (c !== "\\") {
      out += c;
      continue;
    }
    i++;
    if (i >= value.length) break; // a lone trailing backslash is dropped
    const e = value[i];
    if (e === "s") out += " ";
    else if (e === ":") out += ";";
    else if (e === "r") out += "\r";
    else if (e === "n") out += "\n";
    else out += e; // covers "\\" and unknown escapes
  }
  return out;
}

/** Parse one line, or null when it is not a well-formed IRC line. */
export function parseIrc(raw: string): IrcLine | null {
  let line = raw;
  // Strip a trailing CR/LF if the source left one.
  while (line.length > 0) {
    const last = line.charCodeAt(line.length - 1);
    if (last !== 10 && last !== 13) break;
    line = line.slice(0, -1);
  }

  let pos = 0;
  let tags = "";
  if (line.charCodeAt(0) === 64 /* @ */) {
    const space = line.indexOf(" ");
    if (space < 0) return null;
    tags = line.slice(1, space);
    pos = space + 1;
  }

  let nick = "";
  if (line.charCodeAt(pos) === 58 /* : */) {
    const space = line.indexOf(" ", pos);
    if (space < 0) return null;
    const prefix = line.slice(pos + 1, space);
    const bang = prefix.indexOf("!");
    if (bang > 0) nick = prefix.slice(0, bang);
    pos = space + 1;
  }

  // The trailing part starts at the first " :" after the command.
  let trailing = "";
  let middleEnd = line.indexOf(" :", pos);
  if (middleEnd >= 0) {
    trailing = line.slice(middleEnd + 2);
  } else {
    middleEnd = line.length;
  }
  const middle = line.slice(pos, middleEnd);

  const space = middle.indexOf(" ");
  const command = (space < 0 ? middle : middle.slice(0, space)).toUpperCase();
  if (command === "") return null;

  let channel = "";
  if (space >= 0) {
    const hash = middle.indexOf("#", space);
    if (hash >= 0) {
      const end = middle.indexOf(" ", hash);
      channel = middle.slice(hash + 1, end < 0 ? middle.length : end);
      // Without " :", the last parameter after the channel is the trailing one
      // (robotty sends "CLEARCHAT #chan someuser").
      if (end >= 0 && middleEnd === line.length) {
        trailing = middle.slice(middle.lastIndexOf(" ") + 1);
      }
    }
  }

  const login = command === "CLEARCHAT" ? trailing.trim().toLowerCase() : nick.toLowerCase();
  return new ParsedLine(tags, command, channel, login, trailing);
}
