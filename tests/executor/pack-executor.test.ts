import { describe, expect, it } from "vitest";
import type { PendingAction } from "../../src/confirm/confirmation.ts";
import { createPackExecutor } from "../../src/executor/pack-executor.ts";
import type { WriteCall, WriteResult } from "../../src/packs/engine.ts";

const action = (over: Partial<PendingAction> = {}): PendingAction => ({
  id: "a1",
  kind: "notes.create_note",
  params: { pack: "notes", op: "create_note", params: { title: "Milk", colorId: 2 }, fills: { noteTitle: "x" } },
  summary: "create the note 'Milk' in blue",
  tier: 1,
  origin: "telegram",
  createdAt: 0,
  expiresAt: 1,
  ...over,
});

describe("pack executor", () => {
  it("sends the confirmed write through the writer and reports it in the app's own words", async () => {
    const calls: WriteCall[] = [];
    const executor = createPackExecutor({ execute: async (c) => (calls.push(c), { ok: true } as WriteResult) });
    const result = await executor.run(action());
    expect(calls).toEqual([{ pack: "notes", op: "create_note", params: { title: "Milk", colorId: 2 }, fills: { noteTitle: "x" } }]);
    expect(result).toEqual({ ok: true, message: "Done: create the note 'Milk' in blue." });
  });

  it("reports a failure without the service's text, and says it may be partly done", async () => {
    const executor = createPackExecutor({ execute: async () => ({ ok: false, error: "status 500 with secret sk-123" }) });
    const result = await executor.run(action());
    expect(result.ok).toBe(false);
    expect(result.message).not.toContain("sk-123");
    expect(result.message).toContain("partly done");
  });

  it("refuses an action whose stored data is not a pack write", async () => {
    const executor = createPackExecutor({ execute: async () => ({ ok: true }) });
    expect((await executor.run(action({ params: { nonsense: true } }))).ok).toBe(false);
  });
});
