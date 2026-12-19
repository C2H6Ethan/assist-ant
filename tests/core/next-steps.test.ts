import { describe, expect, it } from "vitest";
import { createSession } from "../../src/agent/tools.ts";
import { talkPage } from "../../src/dashboard/pages/talk.ts";
import type { NextStep } from "../../src/core/channel.ts";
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
