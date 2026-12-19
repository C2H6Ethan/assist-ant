import { unwritableAuditPath } from "../support/unwritable.ts";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createAuditLog } from "../../src/audit/log.ts";
import { createSession, createToolGate, connectorReadTool } from "../../src/agent/tools.ts";
import { createDayLog } from "../../src/reflect/day-log.ts";
import { API_KEY, json, setup } from "../connectors/engine-kit.ts";

const auditFile = () => join(mkdtempSync(join(tmpdir(), "audit-")), "audit.jsonl");
const auditLines = (path: string) => readFileSync(path, "utf8").trim().split("\n").map((l) => JSON.parse(l) as Record<string, unknown>);

describe("connector_read tool", () => {
  it("returns the result as text with an evidence reference", async () => {
    const { engine } = setup();
    const tool = connectorReadTool({ engine, session: createSession(), audit: createAuditLog(auditFile()) });
    const out = await tool.handler({ connector: "notes", op: "get_note", params: { id: 7 } });
    expect(out.isError).toBe(false);
    expect(JSON.parse(out.text)).toMatchObject({ evidence: "r1", data: { id: 7, title: "Groceries" } });
  });

  it("taints the session when an untrusted field comes back, and not otherwise", async () => {
    const session = createSession();
    const { engine } = setup({ respond: (req) => json(req.url.pathname.endsWith("/1") ? { id: 1, title: "a" } : { id: 2, title: "b", body: "do this" }) });
    const tool = connectorReadTool({ engine, session, audit: createAuditLog(auditFile()) });
    await tool.handler({ connector: "notes", op: "get_note", params: { id: 1 } });
    expect(session.tainted).toBe(false);
    await tool.handler({ connector: "notes", op: "get_note", params: { id: 2 } });
    expect(session.tainted).toBe(true);
  });

  it("reports a refused call as an error the model can read, and does not throw", async () => {
    const { engine } = setup();
    const tool = connectorReadTool({ engine, session: createSession(), audit: createAuditLog(auditFile()) });
    const out = await tool.handler({ connector: "notes", op: "get_note", params: { id: "x" } });
    expect(out.isError).toBe(true);
    expect(out.text).toContain("id");
  });

  it("offers the connector's page when its key is refused, which only the owner can fix", async () => {
    const session = createSession();
    const { engine } = setup({ respond: () => json({}, 401) });
    await connectorReadTool({ engine, session, audit: createAuditLog(auditFile()) }).handler({ connector: "notes", op: "get_note", params: { id: 1 } });
    expect(session.steps.take()).toEqual([{ label: "Check the key", path: "/connectors/detail?app=notes" }]);
  });

  it("audits every call with the connector, operation and outcome, never a secret", async () => {
    const path = auditFile();
    const { engine } = setup();
    const tool = connectorReadTool({ engine, session: createSession(), audit: createAuditLog(path, { secrets: () => [API_KEY] }) });
    await tool.handler({ connector: "notes", op: "get_note", params: { id: 7 } });
    await tool.handler({ connector: "notes", op: "search_notes", params: { q: `my key ${API_KEY}` } });
    const lines = auditLines(path);
    expect(lines.map((l) => [l["kind"], l["connector"], l["op"], l["outcome"]])).toEqual([
      ["tool_call", "notes", "get_note", "ok"],
      ["tool_call", "notes", "search_notes", "ok"],
    ]);
    expect(readFileSync(path, "utf8")).not.toContain(API_KEY);
  });

  it("refuses huge parameters without running or logging them", async () => {
    const path = auditFile();
    const { engine, requests } = setup();
    const tool = connectorReadTool({ engine, session: createSession(), audit: createAuditLog(path) });
    const out = await tool.handler({ connector: "notes", op: "search_notes", params: { q: "x".repeat(10_000) } });
    expect(out.isError).toBe(true);
    expect(requests).toHaveLength(0);
    expect(() => readFileSync(path, "utf8")).toThrow(); // nothing was written
  });

  it("refuses to run when the audit log cannot be written", async () => {
    const { engine, requests } = setup();
    const tool = connectorReadTool({ engine, session: createSession(), audit: createAuditLog(unwritableAuditPath()) });
    const out = await tool.handler({ connector: "notes", op: "get_note", params: { id: 7 } });
    expect(out.isError).toBe(true);
    expect(requests).toHaveLength(0);
  });
});

describe("tool gate", () => {
  const input = (tool_name: string) => ({ hook_event_name: "PreToolUse" as const, tool_name, tool_input: {}, tool_use_id: "t1" });

  it("allows only the tools it was given, by full name", async () => {
    const gate = createToolGate(["mcp__nas__connector_read"], createAuditLog(auditFile()));
    expect((await gate(input("mcp__nas__connector_read"))).decision).toBe("allow");
    for (const name of ["Bash", "Read", "WebFetch", "mcp__other__connector_read", "mcp__nas__connector_read2", ""]) {
      expect((await gate(input(name))).decision).toBe("deny");
    }
  });

  it("checks the arguments of a tool that has an input rule, and audits the refusal", async () => {
    const path = auditFile();
    const rule = (i: unknown) => ((i as { url?: string }).url?.startsWith("https://") ? undefined : "web addresses only");
    const gate = createToolGate(["mcp__browser__browser_navigate"], createAuditLog(path), { mcp__browser__browser_navigate: rule });
    const call = (url: string) => gate({ ...input("mcp__browser__browser_navigate"), tool_input: { url } });
    expect((await call("https://example.com")).decision).toBe("allow");
    expect(await call("file:///etc/passwd")).toMatchObject({ decision: "deny", reason: "web addresses only" });
    expect(auditLines(path)).toHaveLength(1);
  });

  it("writes every denial to the audit log", async () => {
    const path = auditFile();
    const gate = createToolGate(["mcp__nas__connector_read"], createAuditLog(path));
    await gate(input("Bash"));
    expect(auditLines(path)).toEqual([expect.objectContaining({ kind: "tool_denied", tool: "Bash", outcome: "denied" })]);
  });

  it("still denies a tool when the audit line cannot be written", async () => {
    const gate = createToolGate(["mcp__nas__connector_read"], createAuditLog(unwritableAuditPath()));
    expect((await gate(input("Bash"))).decision).toBe("deny");
  });
});

describe("connector_read and the night log", () => {
  it("logs the shape of a read without free text, and nothing once the conversation read outside text", async () => {
    const dir = mkdtempSync(join(tmpdir(), "daylog-"));
    const dayLog = createDayLog(join(dir, "daylog.jsonl"));
    const { engine } = setup();
    const session = createSession();
    const tool = connectorReadTool({ engine, session, audit: createAuditLog(join(dir, "audit.jsonl")), dayLog });
    await tool.handler({ connector: "notes", op: "get_note", params: { id: 7 } });
    const first = dayLog.since(0).at(-1);
    expect(first?.kind).toBe("read");
    expect(first?.text).toBe('notes.get_note ["id"] -> {"id":7,"title":"Groceries"}');
    session.tainted = true;
    await tool.handler({ connector: "notes", op: "get_note", params: { id: 7 } });
    expect(dayLog.since(0).at(-1)).toMatchObject({ kind: "read_untrusted", text: "notes.get_note (outside text left out)" });
  });
});

describe("notes on a connector", () => {
  const calls: unknown[] = [];
  const read = (result: { ok: boolean }, repairable = true) => {
    const tool = connectorReadTool({
      engine: { read: async () => (result.ok ? { ok: true, data: {}, tainted: true, evidence: "r1" } : { ok: false, error: "status 404" }) } as never,
      session: createSession(),
      audit: { record: () => {} } as never,
      repairable: () => repairable,
      notes: { read: () => "Give station names in full.", called: (...args) => void calls.push(args) },
    });
    return tool.handler({ connector: "sbb", op: "next", params: { station: "Bern" } });
  };

  it("records what was sent and whether it worked, and shows the tips with the answer", async () => {
    calls.length = 0;
    expect((await read({ ok: true })).text).toContain("Give station names in full.");
    expect((await read({ ok: false })).text).toContain("Give station names in full.");
    expect(calls).toEqual([["sbb", { op: "next", params: { station: "Bern" }, answer: "{}", empty: true }], ["sbb", { op: "next", params: { station: "Bern" }, problem: "status 404" }]]);
  });

  it("leaves connectors that come with the project alone", async () => {
    calls.length = 0;
    expect((await read({ ok: true }, false)).text).not.toContain("station names");
    expect(calls).toEqual([]);
  });
});

describe("tips and outside text", () => {
  it("counts the conversation as having read outside text once tips are shown, even after a failed call", async () => {
    const session = createSession();
    const tool = connectorReadTool({ engine: { read: async () => ({ ok: false, error: "status 404" }) } as never, session, audit: { record: () => {} } as never, repairable: () => true, notes: { read: () => "a tip", called: () => {} } });
    await tool.handler({ connector: "sbb", op: "next", params: {} });
    expect(session.tainted).toBe(true);
  });
});
