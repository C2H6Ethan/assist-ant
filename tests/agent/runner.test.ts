import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createAuditLog } from "../../src/audit/log.ts";
import { createClaudeAgentRunner } from "../../src/agent/runner.ts";
import { createSession, connectorReadTool } from "../../src/agent/tools.ts";
import { homeSystemPrompt } from "../../src/agent/prompt.ts";
import { json, setup } from "../connectors/engine-kit.ts";
import { startFakeMessagesApi } from "./fake-messages-api.ts";
import type { FakeMessagesApi, Turn } from "./fake-messages-api.ts";

let dir: string;
let api: FakeMessagesApi | undefined;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "runner-"));
});
afterEach(async () => {
  await api?.close();
  api = undefined;
  rmSync(dir, { recursive: true, force: true });
});

async function build(script: Turn[], respond = () => json({ id: 7, title: "Groceries" }), credential?: () => Record<string, string>, effort?: "low") {
  api = await startFakeMessagesApi(script);
  const kit = setup({ respond });
  const session = createSession();
  const auditPath = join(dir, "audit.jsonl");
  const audit = createAuditLog(auditPath);
  const runner = createClaudeAgentRunner({
    model: "claude-haiku-5-5",
    ...(effort ? { effort } : {}),
    maxTurns: 4,
    maxBudgetUsd: 1,
    systemPrompt: homeSystemPrompt({ operationIndex: kit.engine.index() }),
    tools: [connectorReadTool({ engine: kit.engine, session, audit })],
    audit,
    workDir: join(dir, "work"),
    env: credential
      ? () => ({ ANTHROPIC_BASE_URL: api!.url, DISABLE_TELEMETRY: "1", CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1", DISABLE_AUTOUPDATER: "1", ...credential() })
      : { ANTHROPIC_BASE_URL: api.url, ANTHROPIC_API_KEY: "test-key", DISABLE_TELEMETRY: "1", CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1", DISABLE_AUTOUPDATER: "1" },
  });
  const run = (prompt: string, sessionId?: string) =>
    runner.run({ profile: "home", prompt, ...(sessionId ? { sessionId } : {}), signal: new AbortController().signal });
  return { run, kit, session, auditPath, api };
}
const toolNames = (body: Record<string, unknown> | undefined) => ((body?.["tools"] ?? []) as { name: string }[]).map((t) => t.name).filter((n) => n !== "DeferredToolPlaceholder");

describe("ClaudeAgentRunner (real SDK, fake Messages API)", () => {
  it("answers, and offers the model only connector_read, with the operation index in the system prompt", async () => {
    const { run, api: fake } = await build([{ text: "Hello" }]);
    const result = await run("hi");
    expect(result).toMatchObject({ text: "Hello" });
    expect(result.error).toBeUndefined();
    expect(result.sessionId).toMatch(/\S+/);
    const first = fake.turnRequests()[0];
    expect(toolNames(first)).toEqual(["mcp__nas__connector_read"]);
    expect(JSON.stringify(first?.["system"])).toContain("notes.get_note(id: integer, required)");
  }, 60_000);

  it("asks for the effort it was set to", async () => {
    const { run, api: fake } = await build([{ text: "Hello" }], undefined, undefined, "low");
    await run("hi");
    expect(fake.turnRequests()[0]?.["output_config"]).toMatchObject({ effort: "low" });
  }, 60_000);

  it("reads the credential again for every request, so a key saved in the Dashboard works at once", async () => {
    let key = "first-key-1111";
    const { run, api: fake } = await build([{ text: "one" }, { text: "two" }], undefined, () => ({ ANTHROPIC_API_KEY: key }));
    await run("hi");
    key = "second-key-2222";
    await run("hi again");
    const used = fake.requests.filter((r) => r.scripted).map((r) => r.apiKey);
    expect(used).toEqual(["first-key-1111", "second-key-2222"]);
  }, 60_000);

  it("says when a subscription limit resets, and writes down what kind of failure it was", async () => {
    const reset = Math.floor(Date.now() / 1000) + 3600;
    const headers = { "anthropic-ratelimit-unified-status": "rejected", "anthropic-ratelimit-unified-reset": String(reset), "anthropic-ratelimit-unified-representative-claim": "five_hour" };
    const { run, auditPath } = await build([{ refuse: { status: 429, type: "rate_limit_error", headers } }], undefined, () => ({ CLAUDE_CODE_OAUTH_TOKEN: "sk-ant-oat01-test" }));
    const result = await run("hi");
    expect(result).toMatchObject({ error: "usage_limit", resetsAt: reset });
    expect(readFileSync(auditPath, "utf8")).toContain('"outcome":"usage_limit"');
  }, 60_000);

  it("runs connector_read through the engine and gives the result back to the model", async () => {
    const { run, kit, session, api: fake } = await build([
      { toolUse: { name: "mcp__nas__connector_read", input: { connector: "notes", op: "get_note", params: { id: 7 } } } },
      { text: "Your note is Groceries" },
    ]);
    const result = await run("show note 7");
    expect(result.text).toBe("Your note is Groceries");
    expect(kit.requests).toHaveLength(1);
    expect(JSON.stringify(fake.turnRequests()[1]?.["messages"])).toContain("Groceries");
    expect(session.tainted).toBe(false);
  }, 60_000);

  it("never runs a built-in tool the model asks for, even though none was offered", async () => {
    const marker = join(dir, "marker");
    const { run } = await build([
      { toolUse: { name: "Bash", input: { command: `touch ${marker}` } } },
      { text: "done" },
    ]);
    await run("do something");
    expect(existsSync(marker)).toBe(false);
  }, 60_000);

  it("the deny hook blocks a tool the model was offered but the gate does not allow", async () => {
    const ran: string[] = [];
    api = await startFakeMessagesApi([
      { toolUse: { name: "mcp__nas__secret_tool", input: {} } },
      { text: "done" },
    ]);
    const audit = createAuditLog(join(dir, "gate-audit.jsonl"));
    const tools = ["connector_read", "secret_tool"].map((name) => ({
      name,
      description: name,
      inputShape: {},
      handler: async () => (ran.push(name), { text: "ran", isError: false }),
    }));
    const runner = createClaudeAgentRunner({
      model: "claude-haiku-5-5", maxTurns: 3, maxBudgetUsd: 1, systemPrompt: "x", tools, audit,
      gateAllows: ["connector_read"],
      workDir: join(dir, "gate-work"),
      env: { ANTHROPIC_BASE_URL: api.url, ANTHROPIC_API_KEY: "test-key", DISABLE_TELEMETRY: "1", CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1", DISABLE_AUTOUPDATER: "1" },
    });
    await runner.run({ profile: "home", prompt: "go", signal: new AbortController().signal });
    expect(ran).toEqual([]);
    expect(readFileSync(join(dir, "gate-audit.jsonl"), "utf8")).toContain("tool_denied");
  }, 60_000);

  it("continues an earlier conversation when given its session id", async () => {
    const { run, api: fake } = await build([{ text: "first answer" }, { text: "second answer" }]);
    const one = await run("remember the word pineapple");
    const two = await run("what word?", one.sessionId);
    expect(two.text).toBe("second answer");
    expect(JSON.stringify(fake.turnRequests()[1]?.["messages"])).toContain("pineapple");
  }, 90_000);

  // The library records a conversation's first instructions and reuses them unless told not to, so a connector
  // turned on in the middle of a chat would not exist for the agent until a new chat.
  it("sends the instructions as they are now when it continues a conversation", async () => {
    api = await startFakeMessagesApi([{ text: "first" }, { text: "second" }]);
    let instructions = "You can use: nothing yet.";
    const runner = createClaudeAgentRunner({
      model: "claude-haiku-5-5", maxTurns: 2, maxBudgetUsd: 1, systemPrompt: () => instructions, tools: [{ name: "connector_read", description: "read", inputShape: {}, handler: async () => ({ text: "", isError: false }) }],
      audit: createAuditLog(join(dir, "prompt-audit.jsonl")),
      workDir: join(dir, "prompt-work"),
      env: { ANTHROPIC_BASE_URL: api.url, ANTHROPIC_API_KEY: "test-key", DISABLE_TELEMETRY: "1", CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1", DISABLE_AUTOUPDATER: "1" },
    });
    const signal = new AbortController().signal;
    const one = await runner.run({ profile: "home", prompt: "hello", signal });
    instructions = "You can use: train connections.";
    await runner.run({ profile: "home", prompt: "and now?", sessionId: one.sessionId, signal });
    expect(JSON.stringify(api.turnRequests()[1]?.["system"])).toContain("train connections");
  }, 90_000);

  it("stops promptly when told to, and reports an error without throwing", async () => {
    const gone = await startFakeMessagesApi([]);
    await gone.close(); // its port now refuses connections, so the request keeps retrying
    const runner = createClaudeAgentRunner({
      model: "claude-haiku-5-5",
      maxTurns: 2,
      maxBudgetUsd: 1,
      systemPrompt: "x",
      tools: [],
      audit: createAuditLog(join(dir, "a.jsonl")),
      workDir: join(dir, "work2"),
      env: { ANTHROPIC_BASE_URL: gone.url, ANTHROPIC_API_KEY: "test-key", DISABLE_TELEMETRY: "1", CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1" },
    });
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 3000);
    const started = Date.now();
    const result = await runner.run({ profile: "home", prompt: "hi", signal: controller.signal });
    expect(result.error).toBeDefined();
    expect(Date.now() - started).toBeLessThan(20_000);
  }, 60_000);
});
