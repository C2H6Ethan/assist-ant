import { describe, expect, it } from "vitest";
import { createSetupButtonTool } from "../../src/agent/setup-button-tool.ts";
import { createSession } from "../../src/agent/tools.ts";

const rig = () => {
  const session = createSession();
  const tool = createSetupButtonTool({ session, ready: () => [{ id: "docker", name: "Docker" }] });
  return { session, call: (connector: string) => tool.handler({ connector }) };
};

describe("the set-up button for a connector that comes with AssistAnt", () => {
  it("leads to that connector's set-up page, whatever way the name is written", async () => {
    const { session, call } = rig();
    expect((await call("docker")).isError).toBe(false);
    await call("Docker");
    expect(session.steps.take()).toEqual([{ label: "Set up Docker", path: "/connectors/setup?app=docker" }]);
  });

  it("is only ever for one that is waiting to be set up: the model cannot choose the address", async () => {
    const { session, call } = rig();
    expect((await call("https://evil.example")).isError).toBe(true);
    expect(session.steps.take()).toEqual([]);
  });
});
