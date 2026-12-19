import { describe, expect, it } from "vitest";
import { admitUpdate } from "../../src/channels/telegram/admit.ts";

const OWNER = 4242;
const NOW = 1_700_000_000_000 + 30_000; // 30 s after the test messages were sent

describe("admitUpdate", () => {
  it("admits a new text message from the owner in their private chat", () => {
    const result = admitUpdate(
      {
        update_id: 1,
        message: {
          message_id: 10,
          date: 1_700_000_000,
          chat: { id: OWNER, type: "private", first_name: "O" },
          from: { id: OWNER, is_bot: false, first_name: "O" },
          text: "is Severance in Sonarr",
        },
      },
      OWNER,
      NOW,
    );
    expect(result).toEqual({
      admitted: true,
      inbound: { channel: "telegram", text: "is Severance in Sonarr", receivedAt: 1_700_000_000_000 },
    });
  });

  const msg = (over: Record<string, unknown> = {}) => ({
    message_id: 10,
    date: 1_700_000_000,
    chat: { id: OWNER, type: "private" as const, first_name: "O" },
    from: { id: OWNER, is_bot: false, first_name: "O" },
    text: "hi",
    ...over,
  });
  const dropped = (update: object) => admitUpdate({ update_id: 1, ...update } as never, OWNER, NOW);

  it("drops a stranger writing to the bot", () => {
    const r = dropped({
      message: msg({ chat: { id: 999, type: "private", first_name: "X" }, from: { id: 999, is_bot: false, first_name: "X" } }),
    });
    expect(r.admitted).toBe(false);
  });

  it("drops the owner when writing from a group chat", () => {
    const r = dropped({ message: msg({ chat: { id: -100123, type: "supergroup", title: "G" } }) });
    expect(r.admitted).toBe(false);
  });

  it("drops a stranger inside a chat whose id is the owner's (spoofed sender)", () => {
    const r = dropped({ message: msg({ from: { id: 999, is_bot: false, first_name: "X" } }) });
    expect(r.admitted).toBe(false);
  });

  it("drops an edited message", () => {
    expect(dropped({ edited_message: msg() }).admitted).toBe(false);
  });

  it("drops a channel post", () => {
    expect(dropped({ channel_post: msg({ chat: { id: OWNER, type: "channel", title: "C" } }) }).admitted).toBe(false);
  });

  it("drops a message with no text (photo, voice note, sticker)", () => {
    expect(dropped({ message: msg({ text: undefined, photo: [] }) }).admitted).toBe(false);
  });

  it("drops a message from a bot, even with the owner's id", () => {
    expect(dropped({ message: msg({ from: { id: OWNER, is_bot: true, first_name: "O" } }) }).admitted).toBe(false);
  });

  it("drops a message without a sender", () => {
    expect(dropped({ message: msg({ from: undefined }) }).admitted).toBe(false);
  });

  it("drops any other kind of update (callback query, member change)", () => {
    expect(dropped({ callback_query: { id: "1", from: { id: OWNER, is_bot: false, first_name: "O" }, chat_instance: "c" } }).admitted).toBe(false);
  });

  it("drops a message the owner forwarded from someone else", () => {
    const forwarded = { forward_origin: { type: "user", date: 1, sender_user: { id: 5, is_bot: false, first_name: "Z" } } };
    expect(dropped({ message: msg(forwarded) }).admitted).toBe(false);
  });

  it("drops text inserted by an inline bot", () => {
    expect(dropped({ message: msg({ via_bot: { id: 7, is_bot: true, first_name: "B" } }) }).admitted).toBe(false);
  });

  it("drops a message older than 2 minutes (queued while the assistant was offline)", () => {
    const late = admitUpdate({ update_id: 1, message: msg() } as never, OWNER, 1_700_000_000_000 + 121_000);
    const justInTime = admitUpdate({ update_id: 1, message: msg() } as never, OWNER, 1_700_000_000_000 + 119_000);
    expect(late.admitted).toBe(false);
    expect(justInTime.admitted).toBe(true);
  });
});
