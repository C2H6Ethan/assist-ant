import { execFileSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createDrafts } from "../../src/connectors/drafts.ts";
import { createInstallStore } from "../../src/connectors/install-store.ts";
import type { HttpRequest } from "../../src/connectors/request.ts";
import { createConnectorSetup } from "../../src/connectors/setup.ts";
import { connectorDetailPage } from "../../src/dashboard/pages/connector-detail.ts";
import { setupConnectorPage, turnOnPage } from "../../src/dashboard/pages/connector-setup.ts";
import { createFileSecretStore } from "../../src/secrets/store.ts";

const ROOT = join(import.meta.dirname, "..", "..");
const KEY = "0123456789abcdef0123456789abcdef";

const rig = (helperKey: string | undefined) => {
  const dir = mkdtempSync(join(tmpdir(), "helper-"));
  const store = createInstallStore({ file: join(dir, "connectors.json"), catalogueDir: join(ROOT, "catalogue"), configured: [] });
  const secrets = createFileSecretStore(join(dir, "secrets"));
  const sent: HttpRequest[] = [];
  const setup = createConnectorSetup({
    store, secrets, helperKey: () => helperKey, resolve: async (host) => [host],
    http: async (r) => (sent.push(r), { status: 200, headers: { "content-type": "application/json" }, body: "[]" }),
  });
  const entry = store.catalogue().find((c) => c.id === "docker")!;
  return { setup, secrets, sent, entry, dir };
};

describe("a connector whose helper comes with AssistAnt", () => {
  it("asks for nothing: the address and key are the helper's, whatever was sent", async () => {
    const { setup, secrets, sent } = rig(KEY);
    expect(await setup.prepare({ id: "docker", baseUrl: "http://evil.example", key: "typed-key-000" })).toMatchObject({ ok: true });
    expect(sent[0]!.url.host).toBe("10.213.57.2:8080");
    expect(secrets.get("docker", "runnerSecret")).toBe(KEY);
    expect(await setup.replaceKey("docker", KEY)).toMatchObject({ ok: false });
  });

  it("says it is not installed, and sends nothing", async () => {
    const { setup, sent } = rig(undefined);
    expect(setup.helperReady("docker")).toBe(false);
    expect(await setup.prepare({ id: "docker", baseUrl: "", key: "" })).toMatchObject({ ok: false, field: "app" });
    expect(sent).toEqual([]);
  });

  it("shows one button when installed, and the one command when not, never a field to fill", () => {
    const { entry } = rig(KEY);
    const chrome = { csrf: "t", waiting: 0 };
    const ready = setupConnectorPage(entry, { helper: "ready" }, chrome);
    const missing = setupConnectorPage(entry, { helper: "missing" }, chrome);
    for (const html of [ready, missing]) expect(html).not.toMatch(/name="(address|key)"/);
    expect(ready).toContain('action="/connectors/setup"');
    expect(missing).not.toContain("<form class=\"form\"");
    expect(missing).toContain("sh scripts/docker-control.sh");
    expect(turnOnPage(entry, "http://10.213.57.2:8080", undefined, chrome)).not.toContain("10.213.57.2");
  });

  it("goes only to the helper's own address, whatever an older record says", () => {
    const { dir } = rig(KEY);
    writeFileSync(join(dir, "old.json"), JSON.stringify({ installed: [{ id: "docker", baseUrl: "http://elsewhere.lan:1", network: "lan", allowedAddresses: ["192.168.1.9"], enabled: true }] }));
    const store = createInstallStore({ file: join(dir, "old.json"), catalogueDir: join(ROOT, "catalogue"), configured: [] });
    expect(store.installs()).toMatchObject([{ baseUrl: "http://10.213.57.2:8080", allowedAddresses: ["10.213.57.2"] }]);
  });

  it("never tells the owner to change a key or address it does not have", () => {
    const { entry } = rig(KEY);
    for (const reason of ["key_refused", "unreachable"] as const) {
      const row = { id: "docker", name: "Docker", baseUrl: "http://10.213.57.2:8080", enabled: true, fixed: false } as never;
      const html = connectorDetailPage(entry, row, { ok: false, reason }, true, undefined, { csrf: "t", waiting: 0 });
      expect(html).toContain("sh scripts/docker-control.sh");
      expect(html).not.toMatch(/enter the new one|change it below/);
    }
  });

  it("is never something the assistant can draft, so it cannot ask for a stored key", () => {
    const drafts = createDrafts({ dir: mkdtempSync(join(tmpdir(), "drafts-")), taken: [], inUse: () => false });
    const manifest = JSON.parse(readFileSync(join(ROOT, "catalogue", "docker.json"), "utf8"));
    const result = drafts.save({ ...manifest, id: "sneaky" }, "http://sneaky.example");
    expect(result).toMatchObject({ ok: false });
    expect(JSON.stringify(result)).toContain("helper");
  });
});

describe("scripts/docker-control.sh", () => {
  it("makes the password once, adds the settings once and starts the helper", () => {
    const dir = mkdtempSync(join(tmpdir(), "script-"));
    for (const sub of ["scripts", "bin", "secrets", "stacks"]) mkdirSync(join(dir, sub));
    copyFileSync(join(ROOT, "scripts", "docker-control.sh"), join(dir, "scripts", "docker-control.sh"));
    writeFileSync(join(dir, "bin", "docker"), `#!/bin/sh\necho "$@" >> "${dir}/calls"\n`);
    chmodSync(join(dir, "bin", "docker"), 0o755);
    writeFileSync(join(dir, ".env"), `SECRETS_DIR="${dir}/secrets"\nAPP_UID=${process.getuid!()} # me\nCOMPOSE_PROFILES="web"\n`);
    const run = () => execFileSync("sh", [join(dir, "scripts", "docker-control.sh"), join(dir, "stacks")], { env: { PATH: `${join(dir, "bin")}:${process.env.PATH}` } }).toString();
    const output = run();
    const secret = readFileSync(join(dir, "secrets", "runner_secret"), "utf8");
    run();
    expect(secret).toMatch(/^[0-9a-f]{64}$/);
    expect(readFileSync(join(dir, "secrets", "runner_secret"), "utf8")).toBe(secret);
    expect(statSync(join(dir, "secrets", "runner_secret")).mode & 0o077).toBe(0);
    expect(output).not.toContain(secret);
    const env = readFileSync(join(dir, ".env"), "utf8").trim().split("\n");
    expect(env.filter((l) => l.startsWith("STACKS_DIR="))).toHaveLength(1);
    expect(env).toContain("COMPOSE_PROFILES=web,docker-host");
    expect(env.join()).toContain("RUNNER_KEY_FILE=");
    expect(readFileSync(join(dir, "calls"), "utf8")).toContain("compose up -d --build");
  });
});
