import { describe, expect, it } from "vitest";
import type { Inbound } from "../../src/core/channel.ts";
import { originOf } from "../../src/core/channel.ts";
import { createTalk } from "../../src/dashboard/talk.ts";

const rig = () => {
  const handled: Inbound[] = [];
  let release = () => {};
  const talk = createTalk({
    handle: (msg) => (handled.push(msg), new Promise<void>((done) => (release = done))),
    isIdle: () => true,
    now: () => 1000,
  });
  return { talk, handled, finish: async () => (release(), await new Promise((r) => setTimeout(r, 0))) };
};

describe("typing on the Dashboard", () => {
  it("counts as typed words, like Telegram, not as speech", () => {
    expect(originOf("talk")).toBe("telegram");
    expect(originOf("voice")).toBe("voice");
  });

  it("hands the words to the assistant and keeps them with the answers", async () => {
    const { talk, handled, finish } = rig();
    expect(talk.say("  what is on?  ")).toBe(true);
    expect(handled).toEqual([{ channel: "talk", text: "what is on?", receivedAt: 1000 }]);
    expect(talk.busy()).toBe(true);
    talk.receive({ kind: "reply", text: "Nothing." });
    await finish();
    expect(talk.busy()).toBe(false);
    expect(talk.messages()).toEqual([{ from: "you", text: "what is on?" }, { from: "assistant", text: "Nothing." }]);
  });

  it("ignores empty words and words that are far too long", () => {
    const { talk, handled } = rig();
    expect(talk.say("   ")).toBe(false);
    expect(talk.say("x".repeat(2001))).toBe(false);
    expect(handled).toEqual([]);
  });

  it("does not show a password or key back", () => {
    const { talk } = rig();
    talk.say("my key is sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789");
    expect(talk.messages()[0]!.text).not.toContain("sk-ant");
  });

  it("keeps only the last hundred messages", () => {
    const { talk } = rig();
    talk.receive({ kind: "confirmationText", text: "delete **/old/**?" });
    expect(talk.messages().at(-1)).toEqual({ from: "assistant", text: "delete **/old/**?", exact: true });
    for (let i = 0; i < 130; i++) talk.receive({ kind: "status", text: `n${i}` });
    expect(talk.messages()).toHaveLength(100);
    expect(talk.messages().at(-1)!.text).toBe("n129");
  });
});

describe("speaking to the assistant on the Dashboard", () => {
  it("hands spoken words over as voice from the Talk page room, and shows them like typed ones", () => {
    const { talk, handled } = rig();
    expect(talk.hear("  delete it ")).toBe(true);
    expect(handled).toEqual([{ channel: "voice", room: "talk-page", text: "delete it", receivedAt: 1000 }]);
    expect(originOf(handled[0]!.channel)).toBe("voice");
    expect(talk.messages()).toEqual([{ from: "you", text: "delete it" }]);
    expect(talk.busy()).toBe(true);
  });

  it("counts the confirmation as finished when it was shown, since nothing is played yet, so a quick spoken yes is heard", () => {
    let t = 1000;
    const handled: Inbound[] = [];
    const talk = createTalk({ handle: async (m) => void handled.push(m), isIdle: () => true, now: () => t });
    talk.hear("first words");
    expect(handled[0]).not.toHaveProperty("confirmationEndedAt");
    t = 5000;
    talk.receive({ kind: "confirmationText", text: "Delete the file? Say delete it." });
    t = 6000;
    talk.hear("delete it");
    expect(handled[1]).toMatchObject({ confirmationEndedAt: 5000 });
  });

  it("passes on when the speech began, so confirmations can tell it from sound during playback", () => {
    const { talk, handled } = rig();
    talk.hear("yes", { speechStartedAt: 700, confirmationEndedAt: 400 });
    expect(handled[0]).toMatchObject({ speechStartedAt: 700, confirmationEndedAt: 400 });
  });

  it("does not let the page claim a playback end earlier than the moment the confirmation was shown", () => {
    let t = 1000;
    const handled: Inbound[] = [];
    const talk = createTalk({ handle: async (m) => void handled.push(m), isIdle: () => true, now: () => t });
    t = 5000;
    talk.receive({ kind: "confirmationText", text: "Delete it? Say delete it." });
    t = 9000;
    talk.hear("delete it", { speechStartedAt: 8000, confirmationEndedAt: 2000 });
    expect(handled[0]).toMatchObject({ confirmationEndedAt: 5000 });
    talk.hear("delete it", { speechStartedAt: 8500, confirmationEndedAt: 7000 });
    expect(handled[1]).toMatchObject({ confirmationEndedAt: 7000 });
  });

  it("a spoken \"new chat\" starts a new conversation like the button, and clears the page", () => {
    const handled: Inbound[] = [];
    const talk = createTalk({ handle: async (m) => void handled.push(m), isIdle: () => true, now: () => 1 });
    talk.hear("what is the weather", undefined);
    expect(talk.hear("New chat.", undefined)).toBe(true);
    expect(handled[1]).toMatchObject({ channel: "talk", text: "/new" });
    expect(talk.messages()).toEqual([]);
    expect(talk.hear("start a new conversation", undefined)).toBe(true);
    expect(handled[2]).toMatchObject({ text: "/new" });
    talk.hear("make a new chat room list", undefined);
    expect(handled[3]).toMatchObject({ channel: "voice", text: "make a new chat room list" });
  });

  it("marks answers to spoken requests to be read aloud, in order, and leaves typed requests and status notes silent", () => {
    const { talk } = rig();
    talk.say("typed question");
    talk.receive({ kind: "reply", text: "typed answer" });
    expect(talk.messages().at(-1)).not.toHaveProperty("speak");
    talk.hear("spoken question");
    talk.receive({ kind: "reply", text: "first" });
    talk.receive({ kind: "status", text: "watch fired" });
    talk.receive({ kind: "confirmationText", text: "Delete it? Say delete it." });
    const last3 = talk.messages().slice(-3);
    expect(last3[0]).toMatchObject({ text: "first", speak: 1, say: "first." });
    expect(last3[1]).not.toHaveProperty("speak");
    expect(last3[2]).toMatchObject({ exact: true, speak: 2 });
  });

  it("never lets speech act as a typed command", () => {
    const { talk, handled } = rig();
    expect(talk.hear("/new")).toBe(false);
    expect(talk.hear("/stop")).toBe(false);
    expect(handled).toEqual([]);
  });

  it("ignores empty or far too long speech and does not show a spoken key back", () => {
    const { talk, handled } = rig();
    expect(talk.hear("  ")).toBe(false);
    expect(talk.hear("x".repeat(2001))).toBe(false);
    expect(handled).toEqual([]);
    talk.hear("my key is sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789");
    expect(talk.messages()[0]!.text).not.toContain("sk-ant");
  });
});

