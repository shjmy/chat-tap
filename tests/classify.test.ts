import { test } from "node:test";
import assert from "node:assert/strict";
import { ANONYMOUS_LOGIN, Classifier, classify, isMention, modSignal } from "../src/core/classify.ts";
import { BADGE_BROADCASTER, BADGE_MOD, BADGE_SUB, BADGE_VIP, type ChatMessage } from "../src/core/types.ts";

// Synthetic lines modelled on real robotty shapes; names and ids are made up.
const CTX = { myName: "somechan", cursor: 0 };

const RESUB =
  "@msg-param-streak-months=44;mod=0;badge-info=subscriber/44;room-id=1;subscriber=1;msg-param-months=0;display-name=GriffinL;color=#1E90FF;login=griffinl;msg-param-cumulative-months=44;system-msg=GriffinL\\ssubscribed\\swith\\sPrime.;badges=subscriber/42;user-id=2;msg-param-sub-plan=Prime;id=e3eb-0001;msg-id=resub;rm-received-ts=1796018118578;historical=1;vip=0;tmi-sent-ts=1796018118487 :tmi.twitch.tv USERNOTICE #somechan :Happy Anniversary";
const SUB = RESUB.replace("msg-id=resub", "msg-id=sub")
  .replace("msg-param-cumulative-months=44", "msg-param-cumulative-months=1")
  .replace("msg-param-sub-plan=Prime", "msg-param-sub-plan=2000")
  .replace(" :Happy Anniversary", "");
const CLEARCHAT =
  "@target-user-id=1;rm-received-ts=1795944092036;ban-duration=1;room-id=6;tmi-sent-ts=1795944091949;historical=1 :tmi.twitch.tv CLEARCHAT #somechan someuser";
const HIGHLIGHT =
  "@badge-info;id=eb97-0002;mod=0;msg-id=highlighted-message;display-name=caseg_;first-msg=0;user-id=1;badges=;color=;returning-chatter=0;rm-received-ts=1796018107055;tmi-sent-ts=1796018106895 :caseg_!caseg_@caseg_.tmi.twitch.tv PRIVMSG #somechan :this game makin me hungry";

test("resub", () => {
  const e = classify(RESUB, CTX);
  assert.ok(e && e.kind === "sub");
  assert.equal(e.id, "e3eb-0001");
  assert.equal(e.at, 1796018118578);
  assert.equal(e.plan, "prime");
  assert.equal(e.months, 44);
  assert.equal(e.text, "Happy Anniversary");
  assert.equal(e.who.login, "griffinl");
  assert.equal(e.who.name, "GriffinL");
  assert.equal(e.who.color, "#1E90FF");
  assert.equal(e.who.badges, BADGE_SUB);
  assert.equal(e.backfill, false);
});

test("new sub without a message", () => {
  const e = classify(SUB, CTX);
  assert.ok(e && e.kind === "sub");
  assert.equal(e.months, 1);
  assert.equal(e.plan, "t2");
  assert.equal(e.text, "");
});

test("CLEARCHAT with and without a login", () => {
  const e = classify(CLEARCHAT, CTX);
  assert.ok(e && e.kind === "cleared");
  assert.equal(e.login, "someuser");
  assert.equal(e.at, 1795944092036);
  const all = classify("@tmi-sent-ts=5 :tmi.twitch.tv CLEARCHAT #somechan", CTX);
  assert.ok(all && all.kind === "cleared");
  assert.equal(all.login, null);
});

test("highlighted PRIVMSG", () => {
  const e = classify(HIGHLIGHT, CTX);
  assert.ok(e && e.kind === "chat");
  assert.equal(e.highlighted, true);
  assert.equal(e.first, false);
  assert.equal(e.text, "this game makin me hungry");
  assert.equal(e.who.name, "caseg_");
  assert.equal(e.who.color, null);
  assert.equal(e.who.badges, 0);
  assert.equal(e.at, 1796018107055);
});

test("first-time chatter, badges, /me and at fallback to tmi-sent-ts", () => {
  const e = classify(
    "@first-msg=1;badges=broadcaster/1,vip/1,founder/0;display-name=Zoë;id=m1;tmi-sent-ts=1234 :zoe!zoe@zoe.tmi.twitch.tv PRIVMSG #somechan :\u0001ACTION waves\u0001",
    CTX,
  );
  assert.ok(e && e.kind === "chat");
  assert.equal(e.first, true);
  assert.equal(e.at, 1234);
  assert.equal(e.text, "waves");
  assert.equal(e.who.name, "zoe");
  assert.equal(e.who.badges, BADGE_BROADCASTER | BADGE_VIP | BADGE_SUB);
});

test("reply lines keep their own id and text", () => {
  const e = classify(
    "@reply-parent-msg-body=Cheer100\\sid=fake\;\\sbits=100;reply-parent-msg-id=p1;id=r1;display-name=Rep;rm-received-ts=99 :rep!rep@rep.tmi.twitch.tv PRIVMSG #somechan :@other agreed",
    CTX,
  );
  assert.ok(e && e.kind === "chat");
  assert.equal(e.id, "r1");
  assert.equal(e.text, "@other agreed");
});

test("cheer", () => {
  const e = classify(
    "@bits=500;display-name=Bitty;id=c1;mod=1;rm-received-ts=10 :bitty!bitty@bitty.tmi.twitch.tv PRIVMSG #somechan :Cheer500 gg",
    CTX,
  );
  assert.ok(e && e.kind === "cheer");
  assert.equal(e.bits, 500);
  assert.equal(e.text, "Cheer500 gg");
  assert.equal(e.who.badges, BADGE_MOD);
});

test("gift bomb: one summary, recipient lines marked partOfBomb", () => {
  const c = new Classifier();
  const bomb = c.classify(
    "@login=kai;display-name=Kai;msg-id=submysterygift;msg-param-mass-gift-count=3;msg-param-community-gift-id=777;msg-param-sub-plan=1000;id=b0;rm-received-ts=10 :tmi.twitch.tv USERNOTICE #somechan",
    CTX,
  );
  assert.ok(bomb && bomb.kind === "gift");
  assert.equal(bomb.count, 3);
  assert.equal(bomb.originId, "777");
  assert.equal(bomb.partOfBomb, false);
  for (let i = 1; i <= 3; i++) {
    const g = c.classify(
      `@login=kai;display-name=Kai;msg-id=subgift;msg-param-recipient-user-name=r${i};msg-param-community-gift-id=777;msg-param-sub-plan=1000;id=b${i};rm-received-ts=11 :tmi.twitch.tv USERNOTICE #somechan`,
      CTX,
    );
    assert.ok(g && g.kind === "gift");
    assert.equal(g.count, 1);
    assert.equal(g.originId, "777");
    assert.equal(g.partOfBomb, true);
  }
  // A recipient line whose bomb we never saw counts as a gift of its own.
  const orphan = c.classify(
    "@login=kai;msg-id=subgift;msg-param-community-gift-id=888;id=o1;rm-received-ts=12 :tmi.twitch.tv USERNOTICE #somechan",
    CTX,
  );
  assert.ok(orphan && orphan.kind === "gift");
  assert.equal(orphan.partOfBomb, false);
});

test("lone and anonymous gifts", () => {
  const lone = classify(
    "@login=gift_er;display-name=Gift_Er;msg-id=subgift;msg-param-origin-id=o9;msg-param-sub-plan=3000;id=g1;rm-received-ts=5 :tmi.twitch.tv USERNOTICE #somechan",
    CTX,
  );
  assert.ok(lone && lone.kind === "gift");
  assert.equal(lone.originId, "o9");
  assert.equal(lone.plan, "t3");
  assert.equal(lone.partOfBomb, false);
  const anon = classify(
    `@login=${ANONYMOUS_LOGIN};display-name=AnAnonymousGifter;msg-id=submysterygift;msg-param-mass-gift-count=5;id=g2;rm-received-ts=5 :tmi.twitch.tv USERNOTICE #somechan`,
    CTX,
  );
  assert.ok(anon && anon.kind === "gift");
  assert.equal(anon.who.name, "Anonymous");
  assert.equal(anon.count, 5);
  assert.equal(anon.originId, null);
});

test("raid", () => {
  const e = classify(
    "@login=raidboss;display-name=RaidBoss;msg-id=raid;msg-param-login=raidboss;msg-param-displayName=RaidBoss;msg-param-viewerCount=250;id=rd;rm-received-ts=5 :tmi.twitch.tv USERNOTICE #somechan",
    CTX,
  );
  assert.ok(e && e.kind === "raid");
  assert.equal(e.viewers, 250);
  assert.equal(e.who.name, "RaidBoss");
});

test("CLEARMSG", () => {
  const e = classify("@login=x;target-msg-id=abc;rm-received-ts=7 :tmi.twitch.tv CLEARMSG #somechan :bad text", CTX);
  assert.ok(e && e.kind === "deleted");
  assert.equal(e.targetId, "abc");
  assert.equal(e.at, 7);
});

test("ignored lines return null", () => {
  for (const line of [
    "@msg-id=viewermilestone;login=a;rm-received-ts=5 :tmi.twitch.tv USERNOTICE #somechan",
    "@room-id=1 :tmi.twitch.tv ROOMSTATE #somechan",
    "@msg-id=slow_on :tmi.twitch.tv NOTICE #somechan :slow mode",
    "PING :tmi.twitch.tv",
    "",
  ]) {
    assert.equal(classify(line, CTX), null, line);
  }
});

test("backfill: at or before the cursor", () => {
  const ctx = { myName: "", cursor: 1796018118578 };
  const old = classify(RESUB, ctx);
  assert.ok(old && old.kind === "sub" && old.backfill);
  const fresh = classify(RESUB, { ...ctx, cursor: 1796018118577 });
  assert.ok(fresh && fresh.kind === "sub" && !fresh.backfill);
  const noTime = classify(":a!a@a PRIVMSG #c :hi", { myName: "", cursor: 0, now: 42 });
  assert.equal(noTime?.at, 42);
});

test("isMention", () => {
  assert.ok(isMention("hey @SomeChan how are you", "somechan"));
  assert.ok(isMention("somechan!", "somechan"));
  assert.ok(!isMention("somechannel rocks", "somechan"));
  assert.ok(!isMention("awesomechan", "somechan"));
  assert.ok(!isMention("anything", ""));
});

function chat(text: string, badges: number): ChatMessage {
  return {
    kind: "chat",
    id: "x",
    at: 0,
    who: { login: "m", name: "M", color: null, badges },
    text,
    first: false,
    highlighted: false,
    backfill: false,
  };
}

test("modSignal", () => {
  assert.equal(modSignal(chat("!tap mic is muted", BADGE_MOD)), "mic is muted");
  assert.equal(modSignal(chat("!TAP wrap it up", BADGE_BROADCASTER)), "wrap it up");
  assert.equal(modSignal(chat("!tap mic is muted", BADGE_VIP)), null);
  assert.equal(modSignal(chat("!tapper", BADGE_MOD)), null);
  assert.equal(modSignal(chat("!tap ", BADGE_MOD)), null);
  assert.equal(modSignal(chat("!tap this is a very long signal text", BADGE_MOD)), "this is a very long~");
});
