import { describe, expect, it } from "vitest";
import { createCore } from "../../src/core/core.ts";
import type { Inbound, Outbound } from "../../src/core/channel.ts";
import { ScriptedAgentRunner } from "../support/scripted-runner.ts";

const msg = (text: string): Inbound => ({ channel: "telegram", text, receivedAt: Date.now() });

function build(runner = new ScriptedAgentRunner()) {
  const sent: Outbound[] = [];
  const core = createCore({ runner, send: async (m) => void sent.push(m) });
  return { core, runner, sent };
}
const tick = () => new Promise((r) => setTimeout(r, 10));

describe("core", () => {
  it("passes the owner's message to the home agent and sends its answer back", async () => {
    const { core, runner, sent } = build();
    await core.handle(msg("is Severance in Sonarr"));
    expect(runner.requests[0]).toMatchObject({ profile: "home", prompt: "is Severance in Sonarr" });
    expect(sent).toEqual([{ kind: "reply", text: "answer 1: is Severance in Sonarr" }]);
  });

  it("continues the same conversation for the next message", async () => {
    const { core, runner } = build();
    await core.handle(msg("one"));
    await core.handle(msg("two"));
    expect(runner.requests[1]?.sessionId).toBe("s1");
  });

  it("/new starts a fresh conversation, without calling the agent", async () => {
    const { core, runner, sent } = build();
    await core.handle(msg("one"));
    await core.handle(msg("/new"));
    await core.handle(msg("two"));
    expect(runner.requests).toHaveLength(2);
    expect(runner.requests[1]?.sessionId).toBeUndefined();
    expect(sent.map((m) => m.text)).toContain("Started a new conversation.");
  });

  it("tells the rest of the app when a new conversation starts", async () => {
    const sent: Outbound[] = [];
    let resets = 0;
    const core = createCore({ runner: new ScriptedAgentRunner(), send: async (m) => void sent.push(m), onNewConversation: () => resets++ });
    await core.handle(msg("/new"));
    expect(resets).toBe(1);
  });

  it("tells the owner when the agent fails, without details", async () => {
    const { core, sent } = build(new ScriptedAgentRunner(() => ({ text: "", sessionId: "s1", error: "401 token sk-ant-secret" })));
    await core.handle(msg("hi"));
    expect(sent).toHaveLength(1);
    expect(sent[0]!.text).not.toContain("sk-ant");
    expect(sent[0]!.text.toLowerCase()).toContain("went wrong");
  });

  it("runs one request at a time, in order", async () => {
    const order: string[] = [];
    const { core } = build(
      new ScriptedAgentRunner(async (req) => {
        order.push(`start ${req.prompt}`);
        await new Promise((r) => setTimeout(r, 30));
        order.push(`end ${req.prompt}`);
        return { text: req.prompt, sessionId: "s1" };
      }),
    );
    await Promise.all([core.handle(msg("a")), core.handle(msg("b"))]);
    expect(order).toEqual(["start a", "end a", "start b", "end b"]);
  });

  it("says it is busy when three requests are already waiting", async () => {
    const { core, sent } = build(new ScriptedAgentRunner(() => new Promise((r) => setTimeout(() => r({ text: "ok", sessionId: "s" }), 50))));
    const all = ["1", "2", "3", "4", "5"].map((t) => core.handle(msg(t)));
    await Promise.all(all);
    expect(sent.filter((m) => m.text.includes("busy"))).toHaveLength(1);
  });

  it("/stop cancels the running request", async () => {
    let aborted = false;
    const { core, sent } = build(
      new ScriptedAgentRunner(
        (req) =>
          new Promise((_resolve, reject) => {
            req.signal.addEventListener("abort", () => {
              aborted = true;
              reject(new Error("aborted"));
            });
          }),
      ),
    );
    const running = core.handle(msg("long task"));
    await tick();
    await core.handle(msg("/stop"));
    await running;
    expect(aborted).toBe(true);
    expect(sent.map((m) => m.text).join("|")).toContain("Stopped.");
  });

  it.each([
    "my key is sk-ant-api03-AbCdEfGhIjKlMnOpQrStUvWxYz0123456789",
    "Authorization: Bearer abcdefghijklmnopqrstuvwxyz0123456789",
    "token ghp_abcdefghijklmnopqrstuvwxyz0123456789",
    "password: hunter2hunter2",
    "AbCdEfGhIjKlMnOpQrStUvWxYz0123456789AbCd",
  ])("refuses text that looks like a secret and points to the panel: %s", async (text) => {
    const { core, runner, sent } = build();
    await core.handle(msg(text));
    expect(runner.requests).toHaveLength(0);
    expect(sent[0]!.text).toContain("panel");
  });

  it.each(["update all containers except jellyfin", "is there a new season of Severance", "what is the weather in Zurich at 10:30"])(
    "lets ordinary text through: %s",
    async (text) => {
      const { core, runner } = build();
      await core.handle(msg(text));
      expect(runner.requests).toHaveLength(1);
    },
  );
});
