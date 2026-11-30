// Word filter for viewer text and names (Google Play / App Store UGC rules).
// A short built-in list of severe slurs plus the streamer's own words. Before matching, text is
// folded: lower case, leetspeak (0->o, 1/!/|->i, 3->e, 4/@->a, 5/$->s, 7->t, 8->b, 9->g), accented
// Latin and a few Cyrillic/Greek look-alikes to plain letters. Repeated letters are allowed
// ("niiice" matches "nice"), but never fewer than the word has ("niger" does not match a word
// spelled with "gg"). Matching is by whole word plus a plural "s"/"z", so ordinary words that
// merely contain a listed word ("class", "assume", "Scunthorpe") are not hit.
// Pure: no device calls.

/** What a name that hits the filter is replaced with. */
export const BLOCKED_NAME_FALLBACK = "a supporter";

/** What a blocked word is replaced with in mask(). */
export const MASK = "***";

/**
 * The built-in list, rot13-encoded so the source is not a wall of slurs. Kept modest on purpose:
 * severe slurs and hate terms only, no general profanity (the streamer adds their own words).
 * Words with a common innocent meaning ("chink in the armour") are left out.
 */
const BUILT_IN_ROT13 =
  "avttre avttn snttbg fcvp xvxr genaal jrgonpx tbbx ornare enturnq gbjryurnq fnaqavttre";

/** Endings allowed after a listed word. Only plurals: "-ed", "-es" would hit "spiced", "spices". */
const SUFFIXES = ["s", "z"];

function rot13(s: string): string {
  let out = "";
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    out += c >= 97 && c <= 122 ? String.fromCharCode(((c - 97 + 13) % 26) + 97) : s[i];
  }
  return out;
}

// Latin-1 letters U+00C0..U+00FF folded to a plain letter (" " = not a letter).
const LATIN1 = "aaaaaaaceeeeiiiidnooooox" + "ouuuuyps" + "aaaaaaaceeeeiiiidnooooo " + "ouuuuypy";
// Cyrillic and Greek look-alikes, as pairs of (character, letter).
const LOOKALIKES =
  "аaеeоoрpсcуyхxіiјjѕs" +
  "АaВbЕeКkМmНhОoРpСcТtХxІi" +
  "οoαaιiνvΟoΑaΙiΝnΚkΤtΕe";

/**
 * The plain letter a character folds to, "" for a word character that adds no letter (such as a
 * digit with no look-alike), or null for a separator.
 */
function foldChar(c: number): string | null {
  if (c >= 97 && c <= 122) return String.fromCharCode(c);
  if (c >= 65 && c <= 90) return String.fromCharCode(c + 32);
  switch (c) {
    case 48: // 0
      return "o";
    case 49: // 1
    case 33: // !
    case 124: // |
      return "i";
    case 51: // 3
      return "e";
    case 52: // 4
    case 64: // @
      return "a";
    case 53: // 5
    case 36: // $
      return "s";
    case 55: // 7
      return "t";
    case 56: // 8
      return "b";
    case 57: // 9
      return "g";
  }
  if (c >= 48 && c <= 57) return ""; // 2 and 6: part of the word, no letter
  if (c >= 0xc0 && c <= 0xff) {
    const l = LATIN1[c - 0xc0];
    return l === " " ? null : l;
  }
  if (c >= 0x380) {
    const ch = String.fromCharCode(c);
    for (let i = 0; i < LOOKALIKES.length; i += 2) {
      if (LOOKALIKES[i] === ch) return LOOKALIKES[i + 1];
    }
  }
  return null;
}

interface Token {
  /** Span in the original text. */
  readonly start: number;
  readonly end: number;
  /** Folded letters, a to z only. */
  readonly letters: string;
}

/** Split into words of foldable characters. A leading "@" (a mention) and trailing "!"/"|" are punctuation. */
function tokenize(text: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < text.length) {
    while (i < text.length && (foldChar(text.charCodeAt(i)) === null || text.charCodeAt(i) === 64)) i++;
    const start = i;
    let letters = "";
    while (i < text.length) {
      const f = foldChar(text.charCodeAt(i));
      if (f === null) break;
      letters += f;
      i++;
    }
    let end = i;
    while (end > start) {
      const c = text.charCodeAt(end - 1);
      if (c !== 33 && c !== 124) break;
      end--;
      letters = letters.slice(0, -1);
    }
    if (letters !== "") tokens.push({ start, end, letters });
  }
  return tokens;
}

/** Fold a listed word the same way as text (so a user may type "b4d"). */
function foldWord(word: string): string {
  let out = "";
  for (let i = 0; i < word.length; i++) {
    const f = foldChar(word.charCodeAt(i));
    if (f) out += f;
  }
  return out;
}

/**
 * True when `word` is `pattern` with each letter repeated at least as often as in the pattern,
 * optionally followed by one of the allowed suffixes.
 */
function matchesWord(word: string, pattern: string): boolean {
  let i = 0;
  let j = 0;
  while (j < pattern.length) {
    const c = pattern[j];
    let need = 0;
    while (j < pattern.length && pattern[j] === c) {
      need++;
      j++;
    }
    let have = 0;
    while (i < word.length && word[i] === c) {
      have++;
      i++;
    }
    if (have < need) return false;
  }
  if (i === word.length) return true;
  return SUFFIXES.indexOf(word.slice(i)) >= 0;
}

export class WordFilter {
  /** Each entry is one or more folded words that must appear in a row. */
  private readonly entries: string[][] = [];
  /** Built-in words for the stricter substring check on names. */
  private readonly nameStems: string[] = [];

  constructor(extraWords: readonly string[] = []) {
    const builtIn = rot13(BUILT_IN_ROT13).split(" ");
    for (const word of builtIn) {
      this.entries.push([word]);
      if (word.length >= 5) this.nameStems.push(word);
    }
    for (const entry of extraWords) {
      const words: string[] = [];
      for (const part of entry.split(" ")) {
        const folded = foldWord(part);
        if (folded !== "") words.push(folded);
      }
      if (words.length > 0) this.entries.push(words);
    }
  }

  /** True when the text contains a blocked word. */
  isBlocked(text: string): boolean {
    return this.findMatches(tokenize(text)).length > 0;
  }

  /**
   * True when a name should not be shown. Stricter than text: names have no spaces, so a long
   * built-in word anywhere inside the name ("xXwordXx") also counts.
   */
  isBlockedName(name: string): boolean {
    const tokens = tokenize(name);
    if (this.findMatches(tokens).length > 0) return true;
    let all = "";
    for (const t of tokens) all += t.letters;
    for (const stem of this.nameStems) {
      if (all.indexOf(stem) >= 0) return true;
    }
    return false;
  }

  /** The name, or "a supporter" (or `fallback`) when it hits the filter. */
  safeName(name: string, fallback: string = BLOCKED_NAME_FALLBACK): string {
    return this.isBlockedName(name) ? fallback : name;
  }

  /** The text with each blocked word replaced by "***". Other characters are left as they are. */
  mask(text: string): string {
    const tokens = tokenize(text);
    const hits = this.findMatches(tokens);
    if (hits.length === 0) return text;
    let out = "";
    let pos = 0;
    for (const index of hits) {
      const t = tokens[index];
      if (t.start < pos) continue;
      out += text.slice(pos, t.start) + MASK;
      pos = t.end;
    }
    return out + text.slice(pos);
  }

  /** Indexes of the tokens that are part of a blocked entry, in order. */
  private findMatches(tokens: Token[]): number[] {
    const hits: number[] = [];
    for (let k = 0; k < tokens.length; k++) {
      for (const entry of this.entries) {
        if (k + entry.length > tokens.length) continue;
        let all = true;
        for (let e = 0; e < entry.length && all; e++) {
          all = matchesWord(tokens[k + e].letters, entry[e]);
        }
        if (all) {
          for (let e = 0; e < entry.length; e++) {
            if (hits.indexOf(k + e) < 0) hits.push(k + e);
          }
        }
      }
    }
    hits.sort((a, b) => a - b);
    return hits;
  }
}
