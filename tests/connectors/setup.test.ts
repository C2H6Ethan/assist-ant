import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createInstallStore } from "../../src/connectors/install-store.ts";
import type { HttpRequest, HttpResponse } from "../../src/connectors/request.ts";
import { createConnectorSetup } from "../../src/connectors/setup.ts";
import { createFileSecretStore } from "../../src/secrets/store.ts";

const CATALOGUE = join(import.meta.dirname, "..", "..", "catalogue");
const KEY = "sonarr-key-0123456789abcdef";
const json = (body: unknown, status = 200): HttpResponse => ({ status, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

const rig = (respond: (req: HttpRequest) => HttpResponse = (req) => (req.headers["X-Api-Key"] === KEY ? json([]) : json({}, 401))) => {
  const dir = mkdtempSync(join(tmpdir(), "setup-"));
  const store = createInstallStore({ file: join(dir, "connectors.json"), catalogueDir: CATALOGUE, configured: [] });
  const secrets = createFileSecretStore(join(dir, "secrets"));
  const setup = createConnectorSetup({ store, secrets, http: async (r) => respond(r), resolve: async (host) => (host === "sonarr.lan" ? ["192.168.1.20"] : host === "down.lan" ? ["192.168.1.99"] : []) });
  return { store, secrets, setup };
};
const URL_OK = "http://sonarr.lan:8989";

describe("setting up an app", () => {
  it("checks the address and the key, saves the key, and says what it found", async () => {
    const { setup, secrets, store } = rig();
    const result = await setup.prepare({ id: "sonarr", baseUrl: URL_OK, key: KEY });
    expect(result).toEqual({ ok: true, network: "lan", allowedAddresses: ["192.168.1.20"] });
    expect(secrets.get("sonarr", "apiKey")).toBe(KEY);
    expect(store.installs()).toEqual([]); // nothing is on yet: that needs the owner's approval
  });

  it("says the address cannot be found, keeping nothing", async () => {
    const { setup, secrets } = rig();
    expect(await setup.prepare({ id: "sonarr", baseUrl: "http://nowhere.lan", key: KEY })).toMatchObject({ ok: false, field: "address" });
    expect(secrets.get("sonarr", "apiKey")).toBeUndefined();
  });

  it("says the address cannot be reached when the app does not answer", async () => {
    const { setup } = rig(() => {
      throw new Error("ECONNREFUSED");
    });
    expect(await setup.prepare({ id: "sonarr", baseUrl: URL_OK, key: KEY })).toMatchObject({ ok: false, field: "address", problem: expect.stringContaining("can’t reach") });
  });

  it("says the key was refused, keeping the address but not the key", async () => {
    const { setup, secrets } = rig();
    expect(await setup.prepare({ id: "sonarr", baseUrl: URL_OK, key: "another-key-0123456789abcdef" })).toMatchObject({ ok: false, field: "key", problem: expect.stringContaining("did not accept") });
    expect(secrets.get("sonarr", "apiKey")).toBeUndefined();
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
    r.store.add({ id: "sonarr", baseUrl: URL_OK, network: "lan", allowedAddresses: ["192.168.1.20"], enabled: true });
    return r;
  };

  it("shows it works, using the saved key", async () => {
    const { setup } = await turnedOn();
    expect(await setup.status("sonarr")).toEqual({ ok: true });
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

  it("checks a new address with the saved key, saving nothing", async () => {
    const { setup } = await turnedOn((req) => {
      if (req.address === "192.168.1.99") throw new Error("ECONNREFUSED");
      return req.headers["X-Api-Key"] === KEY ? json([]) : json({}, 401);
    });
    expect(await setup.checkAddress("sonarr", "http://sonarr.lan:8989")).toMatchObject({ ok: true, network: "lan" });
    expect(await setup.checkAddress("sonarr", "http://down.lan:8989")).toMatchObject({ ok: false, field: "address" });
  });

  it("does not check or change an app that is not added", async () => {
    const { setup } = rig();
    expect(await setup.status("sonarr")).toEqual({ ok: false, reason: "not_added" });
    expect(await setup.replaceKey("sonarr", KEY)).toMatchObject({ ok: false });
    expect(setup.turnOff("sonarr")).toMatchObject({ ok: false });
    expect(setup.remove("sonarr")).toMatchObject({ ok: false });
  });
});
