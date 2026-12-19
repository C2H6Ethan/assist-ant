import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { PendingAction } from "../../src/confirm/confirmation.ts";
import { createExecutor } from "../../src/executor/index.ts";
import { createFactStore } from "../../src/memory/facts.ts";

const action = (kind: string, params: Record<string, unknown>, summary = "remember that x"): PendingAction => ({
  id: "a1", kind, params, summary, tier: 1, origin: "voice", createdAt: 0, expiresAt: 1,
});

describe("executor routing", () => {
  const rig = () => {
    const store = createFactStore(join(mkdtempSync(join(tmpdir(), "mx-")), "facts.md"));
    const connectorCalls: string[] = [];
    const executor = createExecutor({ connectors: { execute: async (c) => (connectorCalls.push(`${c.connector}.${c.op}`), { ok: true }) }, facts: store, undoLast: { undo: () => store.undo(), peek: () => store.peek() }, watches: {} as never, webTasks: {} as never, backups: {} as never, strict: {} as never, installs: {} as never });
    return { store, connectorCalls, executor };
  };

  it("saves a confirmed fact", async () => {
    const { store, executor } = rig();
    const result = await executor.run(action("memory:save_fact", { key: "delivery_area", text: "Kreis 4", label: "sensitive" }));
    expect(result).toEqual({ ok: true, message: "Done: remember that x." });
    expect(store.list()).toMatchObject([{ key: "delivery_area" }]);
  });

  it("forgets a confirmed fact", async () => {
    const { store, executor } = rig();
    store.save({ key: "delivery_area", text: "Kreis 4", label: "sensitive" });
    expect((await executor.run(action("memory:forget_fact", { key: "delivery_area" }, "forget that Kreis 4"))).ok).toBe(true);
    expect(store.list()).toEqual([]);
  });

  it("checks the data again: a bad key or a secret-looking text is not saved", async () => {
    const { store, executor } = rig();
    expect((await executor.run(action("memory:save_fact", { key: "Bad Key", text: "x", label: "sensitive" }))).ok).toBe(false);
    expect((await executor.run(action("memory:save_fact", { key: "pw", text: "password is hunter2222", label: "sensitive" }))).ok).toBe(false);
    expect((await executor.run(action("memory:nonsense", {}))).ok).toBe(false);
    expect(store.list()).toEqual([]);
  });

  it("sends everything else to the connector writer", async () => {
    const { executor, connectorCalls } = rig();
    await executor.run(action("notes.create_note", { connector: "notes", op: "create_note", params: {} }));
    expect(connectorCalls).toEqual(["notes.create_note"]);
  });
});
