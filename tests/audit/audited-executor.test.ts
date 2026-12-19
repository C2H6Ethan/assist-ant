import { describe, expect, it } from "vitest";
import { auditedExecutor } from "../../src/audit/audited-executor.ts";
import type { PendingAction } from "../../src/confirm/confirmation.ts";

const action: PendingAction = { id: "a1", kind: "notes.create_note", params: {}, summary: "create the note 'Milk'", tier: 1, origin: "telegram", createdAt: 0, expiresAt: 1 };
const recorder = (failOn?: string) => {
  const lines: { outcome: string }[] = [];
  return { lines, audit: { record: (e: { outcome: string }) => { if (e.outcome === failOn) throw new Error("disk full"); lines.push(e); } } };
};

describe("audited executor", () => {
  it("writes started and then the result, around the real run", async () => {
    const { lines, audit } = recorder();
    const order: string[] = [];
    const run = auditedExecutor({ run: async () => (order.push(`ran after ${lines.length} lines`), { ok: true, message: "Done." }) }, audit);
    expect(await run.run(action)).toEqual({ ok: true, message: "Done." });
    expect(lines.map((l) => l.outcome)).toEqual(["started", "ok"]);
    expect(order).toEqual(["ran after 1 lines"]); // "started" was written before the change
  });

  it("does not run the action when the start cannot be written", async () => {
    const { audit } = recorder("started");
    let ran = false;
    const run = auditedExecutor({ run: async () => ((ran = true), { ok: true, message: "x" }) }, audit);
    expect(await run.run(action)).toEqual({ ok: false, message: "Nothing was changed, because the log could not be written." });
    expect(ran).toBe(false);
  });

  it("still tells the owner the result when the end cannot be written", async () => {
    const { audit } = recorder("ok");
    const run = auditedExecutor({ run: async () => ({ ok: true, message: "Done." }) }, audit);
    expect(await run.run(action)).toEqual({ ok: true, message: "Done." });
  });

  it("records a failure with plain words when the executor itself breaks", async () => {
    const { lines, audit } = recorder();
    const run = auditedExecutor({ run: async () => { throw new Error("socket hang up with a secret"); } }, audit);
    expect(await run.run(action)).toEqual({ ok: false, message: "Something went wrong." });
    expect(lines.map((l) => l.outcome)).toEqual(["started", "failed"]);
  });
});
