import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { PendingAction } from "../../src/confirm/confirmation.ts";
import { createExecutor } from "../../src/executor/index.ts";
import { createStrictMode } from "../../src/settings/strict-mode.ts";

const action = (kind: string, over: Partial<PendingAction> = {}): PendingAction => ({ id: "a1", kind, params: {}, summary: "turn off strict mode", tier: 3, origin: "dashboard", createdAt: 0, expiresAt: 1, ...over });

describe("settings executor", () => {
  const rig = () => {
    const strict = createStrictMode(join(mkdtempSync(join(tmpdir(), "sx-")), "settings.json"));
    strict.set(true);
    const executor = createExecutor({ connectors: { execute: async () => ({ ok: false, error: "x" }) }, facts: {} as never, undoLast: {} as never, watches: {} as never, webTasks: {} as never, backups: {} as never, strict, installs: {} as never });
    return { strict, executor };
  };

  it("turns strict mode off when the owner approved it on the Dashboard", async () => {
    const { strict, executor } = rig();
    expect(await executor.run(action("settings:strict_off"))).toMatchObject({ ok: true });
    expect(strict.isOn()).toBe(false);
  });

  it("does nothing for any other kind, origin or tier", async () => {
    const { strict, executor } = rig();
    for (const bad of [action("settings:strict_on"), action("settings:other"), action("settings:strict_off", { origin: "voice" }), action("settings:strict_off", { tier: 2 })]) {
      expect(await executor.run(bad), bad.kind).toMatchObject({ ok: false });
    }
    expect(strict.isOn()).toBe(true);
  });
});
