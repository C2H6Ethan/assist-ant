import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { PendingAction } from "../../src/confirm/confirmation.ts";
import { createInstallStore } from "../../src/connectors/install-store.ts";
import { createExecutor } from "../../src/executor/index.ts";
import { forgetUnusedKey } from "../../src/executor/connectors-executor.ts";
import { createFileSecretStore } from "../../src/secrets/store.ts";

const CATALOGUE = join(import.meta.dirname, "..", "..", "catalogue");
const action = (kind: string, params: Record<string, unknown>, over: Partial<PendingAction> = {}): PendingAction => ({ id: "a1", kind, params, summary: "turn on Sonarr", tier: 3, origin: "dashboard", createdAt: 0, expiresAt: 1, ...over });
const SONARR = { id: "sonarr", baseUrl: "http://192.168.1.20:8989", network: "lan", allowedAddresses: ["192.168.1.20"] };

describe("connectors executor", () => {
  const rig = () => {
    const store = createInstallStore({ file: join(mkdtempSync(join(tmpdir(), "cx-")), "connectors.json"), catalogueDir: CATALOGUE, configured: [] });
    let changed = 0;
    const replaced: unknown[] = [];
    const executor = createExecutor({ connectors: { execute: async () => ({ ok: false, error: "x" }) }, facts: {} as never, undoLast: {} as never, watches: {} as never, webTasks: {} as never, backups: {} as never, strict: {} as never, installs: { store, drafts: { replace: (m) => (replaced.push(m), true) }, onChange: () => void (changed += 1) } });
    return { store, executor, changed: () => changed };
  };

  it("turns an app on, and tells the assistant to reload what it can do", async () => {
    const { store, executor, changed } = rig();
    expect(await executor.run(action("connectors:turn_on", SONARR))).toMatchObject({ ok: true });
    expect(store.installs().map((i) => i.manifest.id)).toEqual(["sonarr"]);
    expect(changed()).toBe(1);
  });

  it("changes the address of an app that is on", async () => {
    const { store, executor } = rig();
    await executor.run(action("connectors:turn_on", SONARR));
    const next = { id: "sonarr", baseUrl: "http://192.168.1.21:8989", network: "lan", allowedAddresses: ["192.168.1.21"] };
    expect(await executor.run(action("connectors:change_address", next))).toMatchObject({ ok: true });
    expect(store.installs()[0]?.baseUrl).toBe("http://192.168.1.21:8989");
  });

  it("fails without changing anything for bad data, another kind, or a change that did not start on the Dashboard", async () => {
    const { store, executor, changed } = rig();
    for (const bad of [
      action("connectors:turn_on", { ...SONARR, id: "evil" }),
      action("connectors:turn_on", { ...SONARR, baseUrl: 5 }),
      action("connectors:turn_on", { ...SONARR, allowedAddresses: "x" }),
      action("connectors:other", SONARR),
      action("connectors:turn_on", SONARR, { origin: "voice" }),
      action("connectors:turn_on", SONARR, { tier: 2 }),
    ]) {
      expect(await executor.run(bad), JSON.stringify(bad.params) + bad.kind).toMatchObject({ ok: false });
    }
    expect(store.installs()).toEqual([]);
    expect(changed()).toBe(0);
  });
});

describe("a turn-on that was refused or ran out", () => {
  const rig = () => {
    const dir = mkdtempSync(join(tmpdir(), "cx-"));
    const store = createInstallStore({ file: join(dir, "connectors.json"), catalogueDir: CATALOGUE, configured: [] });
    const secrets = createFileSecretStore(join(dir, "secrets"));
    secrets.set("sonarr", "apiKey", "sonarr-key-0123456789abcdef");
    return { store, secrets };
  };

  it("forgets the key saved for it, when the app was never added", () => {
    const { store, secrets } = rig();
    forgetUnusedKey(action("connectors:turn_on", SONARR), { store, secrets });
    expect(secrets.get("sonarr", "apiKey")).toBeUndefined();
  });

  it("keeps the key of an app that is added, and ignores other kinds of action", () => {
    const { store, secrets } = rig();
    store.add({ ...SONARR, network: "lan", enabled: false });
    forgetUnusedKey(action("connectors:turn_on", SONARR), { store, secrets });
    forgetUnusedKey(action("connectors:change_address", SONARR), { store, secrets });
    expect(secrets.get("sonarr", "apiKey")).toBe("sonarr-key-0123456789abcdef");
  });

  it("ignores an action that did not start on the Dashboard", () => {
    const { store, secrets } = rig();
    forgetUnusedKey(action("connectors:turn_on", SONARR, { origin: "telegram" }), { store, secrets });
    expect(secrets.get("sonarr", "apiKey")).toBe("sonarr-key-0123456789abcdef");
  });
});

describe("connectors executor: a new version of a drafted connector", () => {
  const rig = (valid: boolean) => {
    const calls: unknown[][] = [];
    const executor = createExecutor({ connectors: {} as never, facts: {} as never, undoLast: {} as never, watches: {} as never, webTasks: {} as never, backups: {} as never, strict: {} as never, installs: { store: {} as never, drafts: { replace: (...args) => (calls.push(args), valid) }, onChange: () => {} } });
    return { executor, calls };
  };
  const params = { manifest: { id: "x" }, base: "abc" };

  it("applies it when approved on the Dashboard, even though the assistant proposed it", async () => {
    const { executor, calls } = rig(true);
    expect(await executor.run(action("connectors:new_version", params, { origin: "telegram" }))).toMatchObject({ ok: true });
    expect(calls).toEqual([[{ id: "x" }, "abc"]]);
  });

  it("refuses one that did not need the Dashboard, and reports a version that no longer fits", async () => {
    const low = rig(true);
    expect(await low.executor.run(action("connectors:new_version", params, { tier: 2 }))).toMatchObject({ ok: false });
    expect(low.calls).toEqual([]);
    expect(await rig(false).executor.run(action("connectors:new_version", params))).toMatchObject({ ok: false });
  });
});
