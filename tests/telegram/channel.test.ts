import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { TelegramChannel } from "../../src/channels/telegram/channel.ts";
import type { Inbound } from "../../src/core/channel.ts";
import { FakeTelegram } from "./fake-telegram.ts";

const OWNER = 4242;

describe("TelegramChannel", () => {
  let api: FakeTelegram;
  let channel: TelegramChannel;
  const received: Inbound[] = [];

  beforeEach(async () => {
    received.length = 0;
    api = new FakeTelegram();
    await api.listen();
    channel = new TelegramChannel({ token: "123:test", ownerId: OWNER, apiRoot: api.apiRoot });
  });
  afterEach(async () => {
    await channel.stop();
    await api.close();
  });

  const until = async (cond: () => boolean) => {
    for (let i = 0; i < 100 && !cond(); i++) await new Promise((r) => setTimeout(r, 20));
    if (!cond()) throw new Error("timed out waiting");
  };

  it("passes the owner's message to the core", async () => {
    await channel.start((m) => received.push(m));
    api.push(FakeTelegram.message(OWNER, OWNER, "update all containers"));
    await until(() => received.length > 0);
    expect(received).toEqual([
      { channel: "telegram", text: "update all containers", receivedAt: expect.any(Number) },
    ]);
  });

  it("ignores a stranger: nothing reaches the core and nothing is sent back", async () => {
    const log: string[] = [];
    await channel.stop();
    channel = new TelegramChannel({ token: "123:test", ownerId: OWNER, apiRoot: api.apiRoot, log: (l) => log.push(l) });
    await channel.start((m) => received.push(m));
    api.push(FakeTelegram.message(999, 999, "delete everything"));
    api.push(FakeTelegram.message(OWNER, OWNER, "ping"));
    await until(() => received.length > 0);
    expect(received.map((m) => m.text)).toEqual(["ping"]);
    expect(api.sent).toEqual([]);
    expect(log).toEqual(["telegram: dropped update (not the owner)"]);
  });

  it("sends a reply to the owner's chat", async () => {
    await channel.start(() => {});
    await channel.send({ kind: "reply", text: "Severance is in Sonarr." });
    expect(api.sent).toEqual([{ chat_id: OWNER, text: "Severance is in Sonarr." }]);
  });

  it("splits a long message at Telegram's 4096 character limit without losing text", async () => {
    await channel.start(() => {});
    const long = "line of text\n".repeat(500); // 6500 characters
    await channel.send({ kind: "detail", text: long });
    expect(api.sent.length).toBe(2);
    expect(api.sent.every((m) => m.text.length <= 4096 && m.chat_id === OWNER)).toBe(true);
    expect(api.sent.map((m) => m.text).join("")).toBe(long);
  });

  it("keeps running when the core throws while handling a message", async () => {
    const log: string[] = [];
    await channel.stop();
    channel = new TelegramChannel({ token: "123:test", ownerId: OWNER, apiRoot: api.apiRoot, log: (l) => log.push(l) });
    let calls = 0;
    await channel.start((m) => {
      calls++;
      if (calls === 1) throw new Error("boom with 123:test inside");
      received.push(m);
    });
    api.push(FakeTelegram.message(OWNER, OWNER, "first"));
    api.push(FakeTelegram.message(OWNER, OWNER, "second"));
    await until(() => received.length > 0);
    expect(received.map((m) => m.text)).toEqual(["second"]);
    expect(log.join("\n")).not.toContain("123:test");
  });

  it("does not cut an emoji in half when splitting", async () => {
    await channel.start(() => {});
    const text = "😀".repeat(2049); // 4098 UTF-16 units, no line breaks
    await channel.send({ kind: "detail", text });
    expect(api.sent.map((m) => m.text).join("")).toBe(text);
    expect(api.sent.every((m) => !/[\uD800-\uDBFF]$/.test(m.text) && !/^[\uDC00-\uDFFF]/.test(m.text))).toBe(true);
  });

  it("fails to start without putting the token in the error", async () => {
    const gone = new FakeTelegram();
    await gone.listen();
    await gone.close(); // its port now refuses connections
    const dead = new TelegramChannel({ token: "123:secret-token", ownerId: OWNER, apiRoot: gone.apiRoot });
    const error = await dead.start(() => {}).catch((e: Error) => e);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).not.toContain("secret-token");
  });
});
