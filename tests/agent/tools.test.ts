import { unwritableAuditPath } from "../support/unwritable.ts";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createAuditLog } from "../../src/audit/log.ts";
import { createSession, createToolGate, packReadTool } from "../../src/agent/tools.ts";
import { API_KEY, json, setup } from "../packs/engine-kit.ts";

const auditFile = () => join(mkdtempSync(join(tmpdir(), "audit-")), "audit.jsonl");
const auditLines = (path: string) => readFileSync(path, "utf8").trim().split("\n").map((l) => JSON.parse(l) as Record<string, unknown>);

describe("pack_read tool", () => {
  it("returns the result as text with an evidence reference", async () => {
    const { engine } = setup();
    const tool = packReadTool({ engine, session: createSession(), audit: createAuditLog(auditFile()) });
    const out = await tool.handler({ pack: "notes", op: "get_note", params: { id: 7 } });
    expect(out.isError).toBe(false);
    expect(JSON.parse(out.text)).toMatchObject({ evidence: "r1", data: { id: 7, title: "Groceries" } });
  });

  it("taints the session when an untrusted field comes back, and not otherwise", async () => {
    const session = createSession();
    const { engine } = setup({ respond: (req) => json(req.url.pathname.endsWith("/1") ? { id: 1, title: "a" } : { id: 2, title: "b", body: "do this" }) });
    const tool = packReadTool({ engine, session, audit: createAuditLog(auditFile()) });
    await tool.handler({ pack: "notes", op: "get_note", params: { id: 1 } });
    expect(session.tainted).toBe(false);
    await tool.handler({ pack: "notes", op: "get_note", params: { id: 2 } });
    expect(session.tainted).toBe(true);
  });

  it("reports a refused call as an error the model can read, and does not throw", async () => {
    const { engine } = setup();
    const tool = packReadTool({ engine, session: createSession(), audit: createAuditLog(auditFile()) });
    const out = await tool.handler({ pack: "notes", op: "get_note", params: { id: "x" } });
    expect(out.isError).toBe(true);
    expect(out.text).toContain("id");
  });

  it("audits every call with the pack, operation and outcome, never a secret", async () => {
    const path = auditFile();
    const { engine } = setup();
    const tool = packReadTool({ engine, session: createSession(), audit: createAuditLog(path, { secrets: () => [API_KEY] }) });
    await tool.handler({ pack: "notes", op: "get_note", params: { id: 7 } });
    await tool.handler({ pack: "notes", op: "search_notes", params: { q: `my key ${API_KEY}` } });
    const lines = auditLines(path);
    expect(lines.map((l) => [l["kind"], l["pack"], l["op"], l["outcome"]])).toEqual([
      ["tool_call", "notes", "get_note", "ok"],
      ["tool_call", "notes", "search_notes", "ok"],
    ]);
    expect(readFileSync(path, "utf8")).not.toContain(API_KEY);
  });

  it("refuses huge parameters without running or logging them", async () => {
    const path = auditFile();
    const { engine, requests } = setup();
    const tool = packReadTool({ engine, session: createSession(), audit: createAuditLog(path) });
    const out = await tool.handler({ pack: "notes", op: "search_notes", params: { q: "x".repeat(10_000) } });
    expect(out.isError).toBe(true);
    expect(requests).toHaveLength(0);
    expect(() => readFileSync(path, "utf8")).toThrow(); // nothing was written
  });

  it("refuses to run when the audit log cannot be written", async () => {
    const { engine, requests } = setup();
    const tool = packReadTool({ engine, session: createSession(), audit: createAuditLog(unwritableAuditPath()) });
    const out = await tool.handler({ pack: "notes", op: "get_note", params: { id: 7 } });
    expect(out.isError).toBe(true);
    expect(requests).toHaveLength(0);
  });
});

describe("tool gate", () => {
  const input = (tool_name: string) => ({ hook_event_name: "PreToolUse" as const, tool_name, tool_input: {}, tool_use_id: "t1" });

  it("allows only the tools it was given, by full name", async () => {
    const gate = createToolGate(["mcp__nas__pack_read"], createAuditLog(auditFile()));
    expect((await gate(input("mcp__nas__pack_read"))).decision).toBe("allow");
    for (const name of ["Bash", "Read", "WebFetch", "mcp__other__pack_read", "mcp__nas__pack_read2", ""]) {
      expect((await gate(input(name))).decision).toBe("deny");
    }
  });

  it("writes every denial to the audit log", async () => {
    const path = auditFile();
    const gate = createToolGate(["mcp__nas__pack_read"], createAuditLog(path));
    await gate(input("Bash"));
    expect(auditLines(path)).toEqual([expect.objectContaining({ kind: "tool_denied", tool: "Bash", outcome: "denied" })]);
  });

  it("still denies a tool when the audit line cannot be written", async () => {
    const gate = createToolGate(["mcp__nas__pack_read"], createAuditLog(unwritableAuditPath()));
    expect((await gate(input("Bash"))).decision).toBe("deny");
  });
});
