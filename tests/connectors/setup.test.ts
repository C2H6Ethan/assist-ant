import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseManifest } from "../../src/connectors/manifest.ts";
import { createInstallStore } from "../../src/connectors/install-store.ts";
import type { HttpRequest, HttpResponse } from "../../src/connectors/request.ts";
import { createConnectorSetup } from "../../src/connectors/setup.ts";
import { createFileSecretStore } from "../../src/secrets/store.ts";

const CATALOGUE = join(import.meta.dirname, "..", "..", "catalogue");
const KEY = "sonarr-key-0123456789abcdef";
const json = (body: unknown, status = 200): HttpResponse => ({ status, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

const rig = (respond: (req: HttpRequest) => HttpResponse = (req) => (req.headers["X-Api-Key"] === KEY ? json([]) : json({}, 401)), configured: Parameters<typeof createInstallStore>[0]["configured"] = [], clock = { now: 1_000_000 }) => {
  const dir = mkdtempSync(join(tmpdir(), "setup-"));
  const store = createInstallStore({ file: join(dir, "connectors.json"), catalogueDir: CATALOGUE, configured });
  const secrets = createFileSecretStore(join(dir, "secrets"));
  const setup = createConnectorSetup({ store, secrets, now: () => clock.now, http: async (r) => respond(r), resolve: async (host) => (host === "sonarr.lan" ? ["192.168.1.20"] : host === "down.lan" ? ["192.168.1.99"] : []) });
  return { store, secrets, setup, clock };
};
const URL_OK = "http://sonarr.lan:8989";

describe("setting up an app", () => {
  it("saves an app that passed the check, turned off, so leaving the page loses nothing", async () => {
    const { setup, secrets, store } = rig();
    const result = await setup.prepare({ id: "sonarr", baseUrl: URL_OK, key: KEY });
    expect(result).toEqual({ ok: true, network: "lan", allowedAddresses: ["192.168.1.20"] });
    expect(secrets.get("sonarr", "apiKey")).toBe(KEY);
    expect(store.records()).toMatchObject([{ id: "sonarr", baseUrl: URL_OK, enabled: false }]);
    expect(store.installs()).toEqual([]);
    expect(setup.stage("sonarr")).toMatchObject({ ok: true, baseUrl: URL_OK, network: "lan", allowedAddresses: ["192.168.1.20"] });
  });

  it("takes the saved key again only for the saved address", async () => {
    const seen: string[] = [];
    const { setup } = rig((req) => (seen.push(req.url.host), json([])));
    await setup.prepare({ id: "sonarr", baseUrl: URL_OK, key: KEY });
    expect(await setup.prepare({ id: "sonarr", baseUrl: URL_OK, key: "" })).toMatchObject({ ok: true });
    seen.length = 0;
    expect(await setup.prepare({ id: "sonarr", baseUrl: "http://down.lan:8989", key: "" })).toMatchObject({ ok: false, field: "key" });
    expect(seen).toEqual([]);
  });

  it("staging needs a check first, and the check expires after ten minutes", async () => {
    const { setup, clock } = rig();
    expect(setup.stage("sonarr")).toMatchObject({ ok: false });
    await setup.prepare({ id: "sonarr", baseUrl: URL_OK, key: KEY });
    clock.now += 11 * 60_000;
    expect(setup.stage("sonarr")).toMatchObject({ ok: false, error: expect.stringContaining("again") });
  });

  it("a failed check drops an earlier one for the same app", async () => {
    const { setup } = rig();
    await setup.prepare({ id: "sonarr", baseUrl: URL_OK, key: KEY });
    await setup.prepare({ id: "sonarr", baseUrl: URL_OK, key: "wrong-key-0123456789abcdef" });
    expect(setup.stage("sonarr")).toMatchObject({ ok: false });
  });

  it("does not replace the key of an app that is on or set in the config file", async () => {
    const on = rig();
    on.secrets.set("sonarr", "apiKey", KEY);
    on.store.add({ id: "sonarr", baseUrl: URL_OK, network: "lan", allowedAddresses: ["192.168.1.20"], enabled: true });
    expect(await on.setup.prepare({ id: "sonarr", baseUrl: URL_OK, key: "other-key-0123456789abcdef" })).toMatchObject({ ok: false, field: "app" });
    const parsed = parseManifest(JSON.parse(readFileSync(join(CATALOGUE, "radarr.json"), "utf8")));
    if (!parsed.ok) throw new Error("catalogue");
    let asked = 0;
    const pinned = rig(() => (asked++, json([])), [{ manifest: parsed.manifest, baseUrl: "http://192.168.1.30:7878", network: "lan", allowedAddresses: ["192.168.1.30"] }]);
    pinned.secrets.set("radarr", "apiKey", KEY);
    expect(await pinned.setup.prepare({ id: "radarr", baseUrl: "http://sonarr.lan:7878", key: "other-key-0123456789abcdef" })).toMatchObject({ ok: false, field: "app" });
    expect(await pinned.setup.replaceKey("radarr", "other-key-0123456789abcdef")).toMatchObject({ ok: false });
    expect(await pinned.setup.checkAddress("radarr", "http://evil.example")).toMatchObject({ ok: false, field: "app" });
    expect(asked).toBe(0);
    expect(pinned.secrets.get("radarr", "apiKey")).toBe(KEY);
  });

  it.each([
    ["too short", "short"],
    ["has a space", "key with a space 0123456789"],
    ["has a line break", "key\nX-Evil: 1-0123456789"],
    ["is empty", ""],
  ])("refuses a key that %s before asking the app anything", async (_why, key) => {
    let asked = 0;
    const { setup } = rig(() => (asked++, json([])));
    expect(await setup.prepare({ id: "sonarr", baseUrl: URL_OK, key })).toMatchObject({ ok: false, field: "key" });
    expect(asked).toBe(0);
  });

  it("refuses an app that is not in the catalogue", async () => {
    const { setup } = rig();
    expect(await setup.prepare({ id: "evil", baseUrl: URL_OK, key: KEY })).toMatchObject({ ok: false, field: "app" });
  });
});

describe("an app that is on", () => {
  const turnedOn = async (respond?: Parameters<typeof rig>[0]) => {
    const r = rig(respond);
    await r.setup.prepare({ id: "sonarr", baseUrl: URL_OK, key: KEY });
    const staged = r.setup.stage("sonarr");
    if (staged.ok) staged.keep();
    r.store.add({ id: "sonarr", baseUrl: URL_OK, network: "lan", allowedAddresses: ["192.168.1.20"], enabled: true });
    return r;
  };

  it("shows it works, using the saved key", async () => {
    const { setup } = await turnedOn();
    expect(await setup.status("sonarr")).toEqual({ ok: true });
  });

  it("asks the app once a minute at most, and again after a key change", async () => {
    let asked = 0;
    const { setup, secrets, clock } = await turnedOn(() => (asked++, json([])));
    const before = asked;
    await setup.status("sonarr");
    await setup.status("sonarr");
    expect(asked - before).toBe(1);
    clock.now += 61_000;
    await setup.status("sonarr");
    expect(asked - before).toBe(2);
    await setup.replaceKey("sonarr", KEY);
    await setup.status("sonarr");
    expect(secrets.get("sonarr", "apiKey")).toBe(KEY);
    expect(asked - before).toBe(4); // the key check, then a fresh status
  });

  it("asks again at once when the address has changed", async () => {
    let asked = 0;
    const { setup, store } = await turnedOn(() => (asked++, json([])));
    await setup.status("sonarr");
    const before = asked;
    store.update("sonarr", { baseUrl: "http://sonarr.lan:9999", network: "lan", allowedAddresses: ["192.168.1.20"] });
    await setup.status("sonarr");
    expect(asked - before).toBe(1);
  });

  it("gives up on a check of a new app or key that never answers", async () => {
    const hang = rig();
    const slow = createConnectorSetup({ store: hang.store, secrets: hang.secrets, deadlineMs: 20, http: () => new Promise(() => {}), resolve: async () => ["192.168.1.20"] });
    expect(await slow.prepare({ id: "sonarr", baseUrl: URL_OK, key: KEY })).toMatchObject({ ok: false, field: "address" });
  });

  it("gives up on an app that never answers", async () => {
    const hang = rig(() => json([]));
    const slow = createConnectorSetup({ store: hang.store, secrets: hang.secrets, now: () => 1, deadlineMs: 20, http: () => new Promise(() => {}), resolve: async () => ["192.168.1.20"] });
    hang.secrets.set("sonarr", "apiKey", KEY);
    hang.store.add({ id: "sonarr", baseUrl: URL_OK, network: "lan", allowedAddresses: ["192.168.1.20"], enabled: true });
    expect(await slow.status("sonarr")).toEqual({ ok: false, reason: "unreachable" });
  });

  it("shows the key was refused when the app stops accepting it", async () => {
    const { secrets, setup } = await turnedOn();
    secrets.set("sonarr", "apiKey", "changed-key-0123456789abcdef");
    expect(await setup.status("sonarr")).toEqual({ ok: false, reason: "key_refused" });
  });

  it("replaces the key only when the new one works; a refused one leaves the old one", async () => {
    const { secrets, setup } = await turnedOn();
    expect(await setup.replaceKey("sonarr", "wrong-key-0123456789abcdef")).toMatchObject({ ok: false, error: expect.stringContaining("did not accept") });
    expect(secrets.get("sonarr", "apiKey")).toBe(KEY);
    secrets.set("sonarr", "apiKey", "old-key-0123456789abcdef"); // the saved key goes stale
    expect(await setup.replaceKey("sonarr", KEY)).toEqual({ ok: true });
    expect(secrets.get("sonarr", "apiKey")).toBe(KEY);
  });

  it("turning off keeps the key and address; removing deletes the key too", async () => {
    const { store, secrets, setup } = await turnedOn();
    expect(setup.turnOff("sonarr")).toEqual({ ok: true });
    expect(store.installs()).toEqual([]);
    expect(secrets.get("sonarr", "apiKey")).toBe(KEY);
    expect(setup.remove("sonarr")).toEqual({ ok: true });
    expect(store.records()).toEqual([]);
    expect(secrets.get("sonarr", "apiKey")).toBeUndefined();
  });

  it("locates a new address without sending the saved key anywhere", async () => {
    let asked = 0;
    const { setup } = await turnedOn((req) => (req.address === "x" ? json([]) : (asked++, json([]))));
    asked = 0;
    expect(await setup.checkAddress("sonarr", "http://sonarr.lan:8989")).toMatchObject({ ok: true, network: "lan" });
    expect(await setup.checkAddress("sonarr", "http://nowhere.lan:8989")).toMatchObject({ ok: false, field: "address" });
    expect(asked).toBe(0);
  });

  it("does not check or change an app that is not added", async () => {
    const { setup } = rig();
    expect(await setup.status("sonarr")).toBeUndefined();
    expect(await setup.replaceKey("sonarr", KEY)).toMatchObject({ ok: false });
    expect(setup.turnOff("sonarr")).toMatchObject({ ok: false });
    expect(setup.remove("sonarr")).toMatchObject({ ok: false });
  });
});
