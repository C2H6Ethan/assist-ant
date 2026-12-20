import { describe, expect, it } from "vitest";
import { createSession } from "../../src/agent/tools.ts";
import { createCore } from "../../src/core/core.ts";
import { talkPage } from "../../src/dashboard/pages/talk.ts";
import type { NextStep, Outbound } from "../../src/core/channel.ts";
import { createTalk } from "../../src/dashboard/talk.ts";

const STEP: NextStep = { label: "Set up <Bot>", path: "/connectors/setup?app=bot" };

describe("next steps under an answer", () => {
  it("are shown on the Talk page as buttons to the Dashboard, and a link the model typed stays text", () => {
    const talk = createTalk({ handle: async () => {}, isIdle: () => true, now: Date.now });
    talk.receive({ kind: "reply", text: "Done. [click](https://evil.example)", steps: [STEP] });
    const html = talkPage(talk.messages(), false, { csrf: "t" } as never);
    expect(html).toContain('<a class="btn" href="/connectors/setup?app=bot">Set up &lt;Bot&gt;</a>');
    expect(html).not.toContain('href="https://evil.example"');
  });

  it("are not repeated", () => {
    const session = createSession();
    session.steps.add(STEP);
    session.steps.add({ ...STEP });
    expect(session.steps.take()).toEqual([STEP]);
    expect(session.steps.take()).toEqual([]);
  });
});

describe("a change that waits for the Dashboard", () => {
  it("is answered with the button that leads there", async () => {
    const sent: Outbound[] = [];
    const core = createCore({
      runner: { run: async () => ({ text: "ok", sessionId: "s" }) },
      send: async (msg) => void sent.push(msg),
      confirmation: { current: () => ({ id: "a", origin: "telegram" }), confirmationText: () => "Approve it on the dashboard.", respond: async () => ({ handled: false }), cancel: () => {} } as never,
      takeSteps: (() => { let asked = 0; return () => (asked++ ? [STEP] : []); })(),
    });
    await core.handle({ channel: "talk", text: "fix it", receivedAt: 0 });
    expect(sent.at(-1)).toMatchObject({ kind: "confirmationText", steps: [STEP] });
  });
});

describe("a confirmation on the Talk page", () => {
  it("is AssistAnt speaking, shown letter for letter", () => {
    const talk = createTalk({ handle: async () => {}, isIdle: () => true, now: Date.now });
    talk.receive({ kind: "confirmationText", text: "add **this**? Say yes.", steps: [STEP] });
    const html = talkPage(talk.messages(), false, { csrf: "t" } as never);
    expect(html).toContain('<span class="who">AssistAnt</span>');
    expect(html).toContain("add **this**? Say yes.");
    expect(html).toContain(">Set up &lt;Bot&gt;</a>");
  });
});
