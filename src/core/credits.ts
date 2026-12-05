// End credits: everyone who supported the stream since the app started, rolled across the front like a
// film's credits when the stream ends. Pure: the model feeds it live paid events, the views draw the roll.
// Only names and amounts are kept, never what a viewer typed.

import { tierForBits, tierForGift, tierForRaid, tierForSub } from "./tiers.ts";
import type { PaidEvent, SubPlan, Tier } from "./types.ts";

/** At most this many supporters get a page of their own; the rest are "AND N MORE". */
export const CREDITS_MAX_PAGES = 20;
/** Supporters remembered (heap). Past this, the smallest are dropped. */
const SUPPORTERS_CAP = 60;

/** Page lengths, ms. */
export const CREDITS_TITLE_MS = 2000;
export const CREDITS_PAGE_MS = 1800;
/** Tier 4 and 5 supporters stay up longer. */
export const CREDITS_BIG_PAGE_MS = 2600;
export const CREDITS_MORE_MS = 2000;
export const CREDITS_END_MS = 4000;

/** What a supporter's page shows: the biggest thing they did. Same kinds as the cards. */
export type CreditKind = "cheer" | "sub" | "gift" | "raid";

export interface CreditLine {
  /** Twitch login, so a timed-out supporter can be taken out. */
  readonly login: string;
  /** Safe display name (already through the word filter). */
  readonly name: string;
  readonly kind: CreditKind;
  /** Bits in total, gifts in total, sub months, or raid viewers. */
  readonly amount: number;
  readonly tier: Tier;
}

export interface CreditsRoll {
  /** One page each, biggest first. Empty when names are off. */
  readonly lines: readonly CreditLine[];
  /** Supporters without a page of their own ("AND N MORE"). */
  readonly more: number;
  /** Everyone counted, for the names-off page ("12 SUPPORTERS"). */
  readonly total: number;
  /** False when names on the front are off: only the count is shown. */
  readonly named: boolean;
}

interface Supporter {
  login: string;
  name: string;
  bits: number;
  gifts: number;
  subMonths: number;
  subPlan: SubPlan | null;
  raid: number;
  /** Arrival order, so equal supporters keep the order they came in. */
  seq: number;
}

/** The pages of a roll, in order, with how long each one stays. */
export type CreditsPage =
  | { readonly kind: "title"; readonly ms: number }
  | { readonly kind: "line"; readonly line: CreditLine; readonly ms: number }
  | { readonly kind: "more"; readonly count: number; readonly ms: number }
  | { readonly kind: "count"; readonly count: number; readonly ms: number }
  | { readonly kind: "end"; readonly ms: number };

export function creditsPages(roll: CreditsRoll): CreditsPage[] {
  const pages: CreditsPage[] = [];
  if (roll.total > 0) pages.push({ kind: "title", ms: CREDITS_TITLE_MS });
  if (roll.named) {
    for (const line of roll.lines) pages.push({ kind: "line", line, ms: line.tier >= 4 ? CREDITS_BIG_PAGE_MS : CREDITS_PAGE_MS });
    if (roll.more > 0) pages.push({ kind: "more", count: roll.more, ms: CREDITS_MORE_MS });
  } else if (roll.total > 0) {
    pages.push({ kind: "count", count: roll.total, ms: CREDITS_MORE_MS });
  }
  pages.push({ kind: "end", ms: CREDITS_END_MS });
  return pages;
}

/** How long the whole roll runs. */
export function creditsDuration(roll: CreditsRoll): number {
  let ms = 0;
  for (const p of creditsPages(roll)) ms += p.ms;
  return ms;
}

/** The page on screen `age` ms into the roll, its index, and ms since it began. */
export function creditsPageAt(pages: readonly CreditsPage[], age: number): { index: number; since: number } {
  let start = 0;
  for (let i = 0; i < pages.length; i++) {
    if (age < start + pages[i].ms || i === pages.length - 1) return { index: i, since: Math.max(0, age - start) };
    start += pages[i].ms;
  }
  return { index: 0, since: 0 };
}

/** The biggest thing a supporter did, as one line. Ties go to bits, then gifts, subs, raids. */
function lineOf(s: Supporter): CreditLine {
  const options: CreditLine[] = [];
  if (s.bits > 0) options.push({ login: s.login, name: s.name, kind: "cheer", amount: s.bits, tier: tierForBits(s.bits) });
  if (s.gifts > 0) options.push({ login: s.login, name: s.name, kind: "gift", amount: s.gifts, tier: tierForGift(s.gifts) });
  if (s.subPlan !== null) options.push({ login: s.login, name: s.name, kind: "sub", amount: s.subMonths, tier: tierForSub(s.subPlan) });
  if (s.raid > 0) options.push({ login: s.login, name: s.name, kind: "raid", amount: s.raid, tier: tierForRaid(s.raid) });
  let best = options[0];
  for (const o of options) if (o.tier > best.tier) best = o;
  return best;
}

/** Everyone who supported since the app started (or since the last reset). */
export class Supporters {
  private byLogin = new Map<string, Supporter>();
  private seq = 0;

  get size(): number {
    return this.byLogin.size;
  }

  /** Count a live paid event. A gift bomb's per-recipient lines must not be passed in. */
  add(ev: PaidEvent, name: string): void {
    let s = this.byLogin.get(ev.who.login);
    if (s === undefined) {
      s = { login: ev.who.login, name, bits: 0, gifts: 0, subMonths: 0, subPlan: null, raid: 0, seq: this.seq++ };
      this.byLogin.set(ev.who.login, s);
      if (this.byLogin.size > SUPPORTERS_CAP) this.dropSmallest();
    }
    s.name = name;
    switch (ev.kind) {
      case "cheer":
        s.bits += ev.bits;
        break;
      case "gift":
        s.gifts += ev.count;
        break;
      case "sub":
        s.subMonths = Math.max(s.subMonths, ev.months);
        if (s.subPlan === null || tierForSub(ev.plan) > tierForSub(s.subPlan)) s.subPlan = ev.plan;
        break;
      case "raid":
        s.raid = Math.max(s.raid, ev.viewers);
        break;
    }
  }

  /** A supporter timed out or banned leaves the credits. */
  remove(login: string): void {
    this.byLogin.delete(login);
  }

  clear(): void {
    this.byLogin.clear();
  }

  /** A snapshot for the roll: biggest tier first, then bigger amounts, then who came first. */
  roll(named: boolean): CreditsRoll {
    const all: Array<{ line: CreditLine; seq: number }> = [];
    for (const s of this.byLogin.values()) all.push({ line: lineOf(s), seq: s.seq });
    all.sort((a, b) => b.line.tier - a.line.tier || b.line.amount - a.line.amount || a.seq - b.seq);
    const lines = named ? all.slice(0, CREDITS_MAX_PAGES).map((x) => x.line) : [];
    return { lines, more: named ? all.length - lines.length : 0, total: all.length, named };
  }

  private dropSmallest(): void {
    let worst: Supporter | null = null;
    let worstLine: CreditLine | null = null;
    for (const s of this.byLogin.values()) {
      const line = lineOf(s);
      if (worstLine === null || worst === null || line.tier < worstLine.tier || (line.tier === worstLine.tier && s.seq > worst.seq)) {
        worst = s;
        worstLine = line;
      }
    }
    if (worst !== null) this.byLogin.delete(worst.login);
  }
}
