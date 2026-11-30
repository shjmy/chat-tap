// Tiers 1 (smallest) to 5 (largest) for paid events, and the one table of tier colours and hold
// times every view uses. Pure: no device calls.
import type { PaidEvent, SubPlan, Tier } from "./types.ts";

export interface TierStyle {
  /** Bits-gem colour as "#RRGGBBAA", softened so it does not bloom on webcams. */
  readonly color: string;
  /** How long a front card of this tier stays, ms. 0 = until OK (the app caps it, MAX_HOLD_MS). */
  readonly holdMs: number;
}

/**
 * Indexed by tier (index 0 is unused so that TIER_STYLE[tier] reads naturally).
 * Colours follow Twitch's Bits gems: grey, purple, teal, blue, red.
 */
export const TIER_STYLE: readonly TierStyle[] = [
  { color: "#000000FF", holdMs: 0 },
  { color: "#B4B4BEFF", holdMs: 4000 }, // 1: grey gem
  { color: "#B07CFFFF", holdMs: 6000 }, // 2: purple gem
  { color: "#3ADCB4FF", holdMs: 8000 }, // 3: teal gem
  { color: "#5AA0FFFF", holdMs: 10000 }, // 4: blue gem
  { color: "#FF6464FF", holdMs: 0 }, // 5: red gem, stays until OK
];

/** The longest a card is held when its hold is "until OK". */
export const MAX_HOLD_MS = 15000;

export function tierColor(tier: Tier): string {
  return TIER_STYLE[tier].color;
}

/** Hold time in ms; 0 means until OK (the app caps it at MAX_HOLD_MS). */
export function holdMs(tier: Tier): number {
  return TIER_STYLE[tier].holdMs;
}

/** Twitch's gem thresholds: 1, 100, 1000, 5000, 10000 bits. */
export function tierForBits(bits: number): Tier {
  if (bits >= 10000) return 5;
  if (bits >= 5000) return 4;
  if (bits >= 1000) return 3;
  if (bits >= 100) return 2;
  return 1;
}

/** Gifted subs: 1, 5, 10, 20, 50 and up. */
export function tierForGift(count: number): Tier {
  if (count >= 50) return 5;
  if (count >= 20) return 4;
  if (count >= 10) return 3;
  if (count >= 5) return 2;
  return 1;
}

/**
 * Subs, kept simple: Prime and tier 1 (new or resub) are tier 2, a tier-2 sub is 3, a tier-3 sub is 4.
 * A sub is never tier 1 (a sub always outranks a 1-bit cheer) nor 5 (kept for the biggest moments).
 */
export function tierForSub(plan: SubPlan): Tier {
  if (plan === "t3") return 4;
  if (plan === "t2") return 3;
  return 2;
}

/** Raids by viewers: under 10, 10+, 50+, 200+, 1000+. */
export function tierForRaid(viewers: number): Tier {
  if (viewers >= 1000) return 5;
  if (viewers >= 200) return 4;
  if (viewers >= 50) return 3;
  if (viewers >= 10) return 2;
  return 1;
}

/** The tier of any paid event. */
export function tierOf(ev: PaidEvent): Tier {
  switch (ev.kind) {
    case "cheer":
      return tierForBits(ev.bits);
    case "sub":
      return tierForSub(ev.plan);
    case "gift":
      return tierForGift(ev.count);
    case "raid":
      return tierForRaid(ev.viewers);
  }
}
