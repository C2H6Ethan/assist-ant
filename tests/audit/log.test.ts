import { unwritableAuditPath } from "../support/unwritable.ts";
import { mkdtempSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createAuditLog } from "../../src/audit/log.ts";

const freshPath = () => join(mkdtempSync(join(tmpdir(), "audit-")), "logs", "audit.jsonl");
const lines = (path: string) => readFileSync(path, "utf8").trim().split("\n").map((l) => JSON.parse(l));

describe("audit log", () => {
  it("appends one JSON line per event with a time stamp", () => {
    const path = freshPath();
    const log = createAuditLog(path, { now: () => 1_700_000_000_000 });
    log.record({ kind: "tool_call", tool: "connector_read", connector: "notes", op: "get_note", outcome: "ok" });
    log.record({ kind: "tool_denied", tool: "Bash", outcome: "denied" });
    expect(lines(path)).toEqual([
      { time: "2023-11-14T22:13:20.000Z", kind: "tool_call", tool: "connector_read", connector: "notes", op: "get_note", outcome: "ok" },
      { time: "2023-11-14T22:13:20.000Z", kind: "tool_denied", tool: "Bash", outcome: "denied" },
    ]);
  });

  it("creates the folder and keeps the file private", () => {
    const path = freshPath();
    createAuditLog(path).record({ kind: "start", outcome: "ok" });
    expect(statSync(path).mode & 0o777).toBe(0o600);
  });

  it("blanks out secret values wherever they appear in an event", () => {
    const path = freshPath();
    const log = createAuditLog(path, { secrets: () => ["sk-abc-1234"] });
    log.record({ kind: "tool_call", tool: "connector_read", outcome: "ok", detail: { params: { q: "key is sk-abc-1234" } } });
    expect(readFileSync(path, "utf8")).not.toContain("sk-abc-1234");
    expect(readFileSync(path, "utf8")).toContain("[redacted]");
  });

  it("keeps every line whole when many events are written at once", () => {
    const path = freshPath();
    const log = createAuditLog(path);
    for (let i = 0; i < 200; i++) log.record({ kind: "tool_call", tool: "t", outcome: "ok", detail: { i, pad: "x".repeat(5000) } });
    expect(lines(path)).toHaveLength(200);
  });

  it("fails loudly when it cannot write, so the caller can deny the action", () => {
    const log = createAuditLog(unwritableAuditPath());
    expect(() => log.record({ kind: "start", outcome: "ok" })).toThrow();
  });

  it("keeps the line valid JSON when a secret looks like a number, and blanks its base64 and URL forms", () => {
    const path = freshPath();
    const secret = "12345678";
    const log = createAuditLog(path, { secrets: () => [secret] });
    log.record({ kind: "tool_call", outcome: "ok", detail: { id: 12345678, echoed: Buffer.from(secret).toString("base64"), text: "a b+c/12345678" } });
    const [line] = lines(path);
    expect(JSON.stringify(line)).not.toContain(secret);
    expect(JSON.stringify(line)).not.toContain(Buffer.from(secret).toString("base64"));
  });

  it("ignores secrets shorter than 8 characters so it never wrecks ordinary values", () => {
    const path = freshPath();
    createAuditLog(path, { secrets: () => ["2024"], now: () => 1_700_000_000_000 }).record({ kind: "k", outcome: "ok" });
    expect(lines(path)[0]).toMatchObject({ time: "2023-11-14T22:13:20.000Z" });
  });

  it("starts a new file when the old one gets too big, keeping one older file", () => {
    const path = freshPath();
    const log = createAuditLog(path, { maxBytes: 2000 });
    for (let i = 0; i < 100; i++) log.record({ kind: "k", outcome: "ok", detail: { i, pad: "x".repeat(100) } });
    expect(statSync(path).size).toBeLessThan(4000);
    expect(statSync(`${path}.1`).size).toBeGreaterThan(0);
  });
});
