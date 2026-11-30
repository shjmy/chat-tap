// Small factories for synthetic ChatEvents. Made-up names only; ids are unique per call unless given.

import type {
  ChatMessage,
  Cheer,
  Cleared,
  Deleted,
  Gift,
  Raid,
  Sub,
  SubPlan,
  Who,
} from "../../src/core/types.ts";
import { BADGE_MOD } from "../../src/core/types.ts";

let counter = 0;
function nextId(prefix: string): string {
  counter++;
  return `${prefix}-${counter}`;
}

export function who(login: string, extra: Partial<Who> = {}): Who {
  return { login, name: login.toUpperCase(), color: null, badges: 0, ...extra };
}

export function mod(login: string): Who {
  return who(login, { badges: BADGE_MOD });
}

export function chat(login: string, text: string, opts: Partial<ChatMessage> = {}): ChatMessage {
  return {
    kind: "chat",
    id: nextId("chat"),
    at: 0,
    who: who(login),
    text,
    first: false,
    highlighted: false,
    backfill: false,
    ...opts,
  };
}

export function cheer(login: string, bits: number, opts: Partial<Cheer> = {}): Cheer {
  return { kind: "cheer", id: nextId("cheer"), at: 0, who: who(login), bits, text: `Cheer${bits}`, backfill: false, ...opts };
}

export function sub(login: string, opts: Partial<Sub> & { plan?: SubPlan } = {}): Sub {
  return { kind: "sub", id: nextId("sub"), at: 0, who: who(login), plan: "t1", months: 1, text: "", backfill: false, ...opts };
}

export function gift(login: string, count: number, opts: Partial<Gift> = {}): Gift {
  return {
    kind: "gift",
    id: nextId("gift"),
    at: 0,
    who: who(login),
    count,
    plan: "t1",
    originId: null,
    partOfBomb: false,
    backfill: false,
    ...opts,
  };
}

export function raid(login: string, viewers: number, opts: Partial<Raid> = {}): Raid {
  return { kind: "raid", id: nextId("raid"), at: 0, who: who(login), viewers, backfill: false, ...opts };
}

export function deleted(targetId: string, at = 0): Deleted {
  return { kind: "deleted", id: nextId("del"), at, targetId };
}

export function cleared(login: string | null, at = 0): Cleared {
  return { kind: "cleared", id: nextId("clr"), at, login };
}
