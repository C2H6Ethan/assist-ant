import { describe, expect, it } from "vitest";
import { withClock } from "../../src/agent/clock.ts";
import { ScriptedAgentRunner } from "../support/scripted-runner.ts";

describe("withClock", () => {
  // A container usually runs on UTC, so without this "the next train" is looked up an hour or two in the past.
  it("tells the agent the owner's local day and time ahead of each request", async () => {
    const runner = new ScriptedAgentRunner();
    const timed = withClock(runner, { now: () => Date.UTC(2026, 11, 20, 14, 10), timeZone: "Europe/Zurich" });
    await timed.run({ profile: "web", prompt: "next train to Bern", signal: new AbortController().signal });
    expect(runner.requests[0]?.prompt).toBe("[From the program, not the owner: it is now Sunday, 20 December 2026, 15:10 (Europe/Zurich).]\n\nnext train to Bern");
  });
});
