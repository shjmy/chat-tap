import { test } from "node:test";
import assert from "node:assert/strict";
import { parseIrc, unescapeTag } from "../src/core/irc.ts";

test("parses tags, prefix, command, channel and trailing", () => {
  const irc = parseIrc(
    "@badge-info=;badges=moderator/1;color=#FF0000;display-name=Some_One;id=abc;mod=1 :some_one!some_one@some_one.tmi.twitch.tv PRIVMSG #somechan :hello there: friend",
  );
  assert.ok(irc);
  assert.equal(irc.command, "PRIVMSG");
  assert.equal(irc.channel, "somechan");
  assert.equal(irc.login, "some_one");
  assert.equal(irc.trailing, "hello there: friend");
  assert.equal(irc.tag("display-name"), "Some_One");
  assert.equal(irc.tag("badge-info"), "");
  assert.equal(irc.tag("mod"), "1");
  assert.equal(irc.tag("bits"), null);
});

test("tag lookup matches whole keys only, in any order", () => {
  const a = parseIrc("@user-id=5;id=x1;msg-id=resub;room-id=9 :tmi.twitch.tv USERNOTICE #c");
  const b = parseIrc("@room-id=9;msg-id=resub;id=x1;user-id=5 :tmi.twitch.tv USERNOTICE #c");
  for (const irc of [a, b]) {
    assert.ok(irc);
    assert.equal(irc.tag("id"), "x1");
    assert.equal(irc.tag("msg-id"), "resub");
    assert.equal(irc.tag("user-id"), "5");
    assert.equal(irc.login, "");
    assert.equal(irc.trailing, "");
    assert.equal(irc.channel, "c");
  }
});

test("tag without value at the end and in the middle", () => {
  const irc = parseIrc("@badge-info;id=1;flags :x!x@x PRIVMSG #c :hi");
  assert.ok(irc);
  assert.equal(irc.tag("badge-info"), "");
  assert.equal(irc.tag("flags"), "");
  assert.equal(irc.tag("id"), "1");
});

test("unescapes tag values", () => {
  assert.equal(unescapeTag("a\\sb\\:c\\\\d\\re\\nf"), "a b;c\\d\re\nf");
  assert.equal(unescapeTag("plain"), "plain");
  assert.equal(unescapeTag("trail\\"), "trail");
  const irc = parseIrc("@system-msg=GriffinL\\ssubscribed\\swith\\sPrime.;id=1 :tmi.twitch.tv USERNOTICE #c :Hi");
  assert.equal(irc?.tag("system-msg"), "GriffinL subscribed with Prime.");
});

test("reply-parent-msg-body with escapes does not confuse the parser", () => {
  const irc = parseIrc(
    "@reply-parent-msg-body=id=5\\s:fake\\sPRIVMSG\\s#x\\s:boo\\:\\sbits=100;reply-parent-user-login=other;id=real;display-name=Rep :rep!rep@rep.tmi.twitch.tv PRIVMSG #somechan :@other yes :)",
  );
  assert.ok(irc);
  assert.equal(irc.tag("id"), "real");
  assert.equal(irc.tag("bits"), null);
  assert.equal(irc.tag("reply-parent-msg-body"), "id=5 :fake PRIVMSG #x :boo; bits=100");
  assert.equal(irc.command, "PRIVMSG");
  assert.equal(irc.channel, "somechan");
  assert.equal(irc.trailing, "@other yes :)");
});

test("CLEARCHAT takes the login from the trailing part", () => {
  const irc = parseIrc(
    "@target-user-id=1;rm-received-ts=1795944092036;ban-duration=1;room-id=6;tmi-sent-ts=1795944091949;historical=1 :tmi.twitch.tv CLEARCHAT #somechan someuser",
  );
  assert.ok(irc);
  assert.equal(irc.command, "CLEARCHAT");
  assert.equal(irc.channel, "somechan");
  assert.equal(irc.login, "someuser");
  assert.equal(irc.trailing, "someuser");
});

test("CLEARCHAT with ' :login' and without a login", () => {
  assert.equal(parseIrc("@x=1 :tmi.twitch.tv CLEARCHAT #c :SomeUser")?.login, "someuser");
  assert.equal(parseIrc(":tmi.twitch.tv CLEARCHAT #c")?.login, "");
});

test("lines without tags or prefix, and garbage", () => {
  const ping = parseIrc("PING :tmi.twitch.tv\r\n");
  assert.equal(ping?.command, "PING");
  assert.equal(ping?.trailing, "tmi.twitch.tv");
  assert.equal(parseIrc(""), null);
  assert.equal(parseIrc("@onlytags"), null);
});
