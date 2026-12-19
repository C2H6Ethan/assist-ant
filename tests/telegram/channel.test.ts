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
  };

  it("passes the owner's message to the core", async () => {
    await channel.start((m) => received.push(m));
    api.push(FakeTelegram.message(OWNER, OWNER, "update all containers"));
    await until(() => received.length > 0);
    expect(received).toEqual([
      { channel: "telegram", text: "update all containers", receivedAt: 1_700_000_000_000 },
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
});
