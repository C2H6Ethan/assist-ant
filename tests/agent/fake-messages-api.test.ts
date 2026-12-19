import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createSdkMcpServer, query, tool } from "@anthropic-ai/claude-agent-sdk";
import type { SDKResultMessage } from "@anthropic-ai/claude-agent-sdk";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { startFakeMessagesApi } from "./fake-messages-api.ts";
import type { FakeMessagesApi, Turn } from "./fake-messages-api.ts";

let dir: string;
let api: FakeMessagesApi | undefined;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "fake-api-"));
});
afterEach(async () => {
  await api?.close();
  api = undefined;
  rmSync(dir, { recursive: true, force: true });
});

async function run(script: Turn[], pings: string[] = []): Promise<{ result: SDKResultMessage; api: FakeMessagesApi }> {
  const fake = await startFakeMessagesApi(script);
  api = fake;
  const server = createSdkMcpServer({
    name: "test",
    tools: [
      tool("ping", "Replies pong", { word: z.string() }, async (args) => {
        pings.push(args.word);
        return { content: [{ type: "text", text: `pong:${args.word}` }] };
      }),
    ],
  });
  let result: SDKResultMessage | undefined;
  for await (const msg of query({
    prompt: "hello",
    options: {
      tools: [],
      settingSources: [],
      permissionMode: "dontAsk",
      model: "claude-haiku-5-5",
      maxTurns: 3,
      persistSession: false,
      cwd: dir,
      mcpServers: { test: server },
      allowedTools: ["mcp__test__ping"],
      env: {
        PATH: process.env["PATH"],
        HOME: dir,
        ANTHROPIC_BASE_URL: fake.url,
        ANTHROPIC_API_KEY: "test-key",
        CLAUDE_CONFIG_DIR: join(dir, "config"),
        DISABLE_TELEMETRY: "1",
        CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
        DISABLE_AUTOUPDATER: "1",
      },
    },
  })) {
    if (msg.type === "result") result = msg;
  }
  if (!result) throw new Error("no result message");
  return { result, api: fake };
}

function toolNames(body: Record<string, unknown> | undefined): string[] {
  const tools = (body?.["tools"] ?? []) as { name: string }[];
  return tools.map((t) => t.name);
}

describe("fake Messages API with the real SDK", () => {
  it("returns a scripted text answer as the result", async () => {
    const { result } = await run([{ text: "Hello from the fake" }]);
    expect(result.subtype).toBe("success");
    expect(result.subtype === "success" ? result.result : "").toBe("Hello from the fake");
  }, 60_000);

  it("runs an in-process MCP tool and sends its result in the next request", async () => {
    const pings: string[] = [];
    const { result, api: fake } = await run(
      [{ toolUse: { name: "mcp__test__ping", input: { word: "abc" } } }, { text: "done" }],
      pings,
    );
    expect(pings).toEqual(["abc"]);
    expect(result.subtype === "success" ? result.result : "").toBe("done");
    const second = fake.turnRequests()[1];
    expect(JSON.stringify(second?.["messages"])).toContain("pong:abc");
  }, 60_000);

  it("does not run a tool that was not offered", async () => {
    const marker = join(dir, "marker");
    await run([
      { toolUse: { name: "Bash", input: { command: `touch ${marker}` } } },
      { text: "done" },
    ]);
    expect(existsSync(marker)).toBe(false);
  }, 60_000);

  it("offers only the allowed tool to the model", async () => {
    const { api: fake } = await run([{ text: "hi" }]);
    // The binary adds a harmless "DeferredToolPlaceholder" entry (tool-search stub); it is not a real tool.
    const names = toolNames(fake.turnRequests()[0]).filter((n) => n !== "DeferredToolPlaceholder");
    expect(names).toEqual(["mcp__test__ping"]);
  }, 60_000);
});
