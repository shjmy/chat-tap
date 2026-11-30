// Text helpers for the bar's fonts, which draw printable ASCII only (other letters come out as boxes).
// Pure: no device calls.

/** True when every character is printable ASCII (space to "~"). An empty string counts as ASCII. */
export function isPrintableAscii(s: string): boolean {
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0x20 || c > 0x7e) return false;
  }
  return true;
}

/** The display name if it is non-empty printable ASCII, else the login (always ASCII on Twitch). */
export function asciiName(displayName: string, login: string): string {
  const name = displayName.trim();
  return name !== "" && isPrintableAscii(name) ? name : login;
}

// How sanitize() treats one non-ASCII code point.
const SPACE = 0; // becomes a space
const DROP = 1; // vanishes: emoji, joiners, variation selectors, invisible characters
const OTHER = 2; // a letter or symbol the font cannot draw: its run becomes one "?"

function classOf(cp: number): number {
  if (cp === 0xa0 || (cp >= 0x2000 && cp <= 0x200a) || cp === 0x202f || cp === 0x205f || cp === 0x3000) {
    return SPACE;
  }
  if (
    cp >= 0x1f000 || // emoji, flags, skin tones, and the U+E0000 tag block (chat clients' "invisible" suffix)
    (cp >= 0x2190 && cp <= 0x21ff) || // arrows
    (cp >= 0x2300 && cp <= 0x23ff) || // misc technical (watch, hourglass)
    (cp >= 0x25a0 && cp <= 0x27bf) || // shapes, misc symbols, dingbats
    (cp >= 0x2b00 && cp <= 0x2bff) || // stars, arrows
    (cp >= 0x200b && cp <= 0x200f) || // zero-width space and joiners, direction marks
    (cp >= 0x2060 && cp <= 0x2064) ||
    (cp >= 0xfe00 && cp <= 0xfe0f) || // variation selectors
    cp === 0xfeff ||
    cp === 0x20e3 || // keycap
    cp === 0x203c ||
    cp === 0x2049 ||
    cp === 0x00a9 ||
    cp === 0x00ae
  ) {
    return DROP;
  }
  return OTHER;
}

/** ASCII stand-ins for common typographic punctuation, so "it’s" stays "it's". */
function asciiFor(cp: number): string | null {
  switch (cp) {
    case 0x2018:
    case 0x2019:
    case 0x201b:
      return "'";
    case 0x201c:
    case 0x201d:
      return '"';
    case 0x2013:
    case 0x2014:
    case 0x2212:
      return "-";
    case 0x2026:
      return "...";
    default:
      return null;
  }
}

/**
 * Make viewer text drawable: printable ASCII only, whitespace collapsed, trimmed.
 * Rule for non-ASCII: a contiguous run of non-ASCII code points becomes one "?" if it holds any
 * letter or symbol, and is dropped if it is made only of emoji parts (pictographs, joiners,
 * variation selectors, invisible characters). Typographic quotes and dashes become ASCII.
 */
export function sanitize(text: string): string {
  let out = "";
  let lastSpace = true; // suppresses leading spaces
  let inRun = false;
  let runHasOther = false;

  const endRun = (): void => {
    if (inRun && runHasOther) {
      out += "?";
      lastSpace = false;
    }
    inRun = false;
    runHasOther = false;
  };
  const addSpace = (): void => {
    if (!lastSpace) {
      out += " ";
      lastSpace = true;
    }
  };

  for (let i = 0; i < text.length; i++) {
    let cp = text.charCodeAt(i);
    if (cp >= 0xd800 && cp <= 0xdbff && i + 1 < text.length) {
      const low = text.charCodeAt(i + 1);
      if (low >= 0xdc00 && low <= 0xdfff) {
        cp = 0x10000 + ((cp - 0xd800) << 10) + (low - 0xdc00);
        i++;
      }
    }

    if (cp < 0x80) {
      endRun();
      if (cp === 0x20 || cp === 0x09 || cp === 0x0a || cp === 0x0d) addSpace();
      else if (cp > 0x20 && cp < 0x7f) {
        out += String.fromCharCode(cp);
        lastSpace = false;
      }
      // other control characters (such as the \x01 of /me) are dropped
      continue;
    }

    const ascii = asciiFor(cp);
    if (ascii !== null) {
      endRun();
      out += ascii;
      lastSpace = false;
      continue;
    }
    const kind = classOf(cp);
    if (kind === SPACE) {
      endRun();
      addSpace();
    } else {
      inRun = true;
      if (kind === OTHER) runHasOther = true;
    }
  }
  endRun();
  return lastSpace && out.length > 0 ? out.slice(0, -1) : out;
}

/** Cut to n characters, ending in "~" when something was cut. */
export function truncate(text: string, n: number): string {
  if (n <= 0) return "";
  if (text.length <= n) return text;
  return n === 1 ? "~" : text.slice(0, n - 1) + "~";
}

/**
 * Word-wrap into at most maxLines lines of at most cols characters. A word longer than a line starts
 * a new line and is hard-broken. When the text does not fit, the last line ends with "~".
 * Expects sanitised text (single spaces).
 */
export function wrap(text: string, cols: number, maxLines: number): string[] {
  const lines: string[] = [];
  if (cols <= 0 || maxLines <= 0) return lines;
  let line = "";
  const words = text.split(" ");
  for (let w = 0; w < words.length && lines.length <= maxLines; w++) {
    let word = words[w];
    if (word === "") continue;
    if (line !== "" && line.length + 1 + word.length <= cols) {
      line += " " + word;
      continue;
    }
    if (line !== "") lines.push(line);
    while (word.length > cols) {
      lines.push(word.slice(0, cols));
      word = word.slice(cols);
    }
    line = word;
  }
  if (line !== "") lines.push(line);
  if (lines.length <= maxLines) return lines;

  const shown = lines.slice(0, maxLines);
  const last = shown[maxLines - 1];
  shown[maxLines - 1] = last.length >= cols ? last.slice(0, cols - 1) + "~" : last + "~";
  return shown;
}
