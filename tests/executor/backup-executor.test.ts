import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { PendingAction } from "../../src/confirm/confirmation.ts";
import { createBackupStore } from "../../src/backup/store.ts";
import { createExecutor } from "../../src/executor/index.ts";

const action = (params: Record<string, unknown>): PendingAction => ({ id: "a1", kind: "backup:restore", params, summary: "restore", tier: 3, origin: "dashboard", createdAt: 0, expiresAt: 1 });

describe("backup executor", () => {
  const rig = () => {
    const dataDir = mkdtempSync(join(tmpdir(), "bx-"));
    writeFileSync(join(dataDir, "facts.md"), "- a | normal | 2026-12-01 | one\n");
    const backups = createBackupStore({ dataDir, now: () => Date.parse("2026-12-19T10:00:00Z"), timeZone: "UTC" });
    const executor = createExecutor({ connectors: { execute: async () => ({ ok: false, error: "x" }) }, facts: {} as never, undoLast: {} as never, watches: {} as never, webTasks: {} as never, backups, strict: {} as never, installs: {} as never });
    return { dataDir, backups, executor };
  };

  it("restores the named backup", async () => {
    const { dataDir, backups, executor } = rig();
    const { name } = backups.create();
    writeFileSync(join(dataDir, "facts.md"), "- changed\n");
    expect(await executor.run(action({ name }))).toMatchObject({ ok: true });
    expect(readFileSync(join(dataDir, "facts.md"), "utf8")).toContain("one");
  });

  it("runs only for a Dashboard action of tier 3", async () => {
    const { dataDir, backups, executor } = rig();
    const { name } = backups.create();
    writeFileSync(join(dataDir, "facts.md"), "- changed\n");
    for (const odd of [{ origin: "voice" as const }, { tier: 1 as const }]) {
      expect(await executor.run({ ...action({ name }), ...odd })).toMatchObject({ ok: false });
    }
    expect(readFileSync(join(dataDir, "facts.md"), "utf8")).toContain("changed");
  });

  it("says where the replaced files went", async () => {
    const { backups, executor, dataDir } = rig();
    const { name } = backups.create();
    writeFileSync(join(dataDir, "facts.md"), "- changed\n");
    expect(await executor.run(action({ name }))).toMatchObject({ ok: true, message: expect.stringContaining("before-restore-") });
  });

  it("fails without changing anything for a name that is not a listed backup", async () => {
    const { dataDir, executor } = rig();
    expect(await executor.run(action({ name: "../facts.md" }))).toMatchObject({ ok: false });
    expect(await executor.run(action({}))).toMatchObject({ ok: false });
    expect(readFileSync(join(dataDir, "facts.md"), "utf8")).toContain("one");
  });
});
