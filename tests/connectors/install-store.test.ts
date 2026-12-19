import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createInstallStore, type InstallRecord } from "../../src/connectors/install-store.ts";
import { parseManifest } from "../../src/connectors/manifest.ts";

const CATALOGUE = join(import.meta.dirname, "..", "..", "catalogue");
const SONARR: InstallRecord = { id: "sonarr", baseUrl: "http://192.168.1.20:8989", network: "lan", allowedAddresses: ["192.168.1.20"], enabled: true };

const rig = (configured: Parameters<typeof createInstallStore>[0]["configured"] = []) => {
  const file = join(mkdtempSync(join(tmpdir(), "inst-")), "connectors.json");
  return { file, make: () => createInstallStore({ file, catalogueDir: CATALOGUE, configured }) };
};

describe("install store", () => {
  it("starts with nothing installed, and lists the catalogue", () => {
    const { make } = rig();
    const store = make();
    expect(store.installs()).toEqual([]);
    expect(store.catalogue().map((c) => c.id)).toEqual(["docker", "homeassistant", "radarr", "sonarr"]);
    expect(store.catalogue().find((c) => c.id === "sonarr")).toMatchObject({ name: "Sonarr", summary: "Find shows and add them to your library." });
  });

  it("installs a catalogue connector, which then stays after a restart", () => {
    const { make } = rig();
    expect(make().add(SONARR)).toEqual({ ok: true });
    const again = make();
    expect(again.installs().map((i) => [i.manifest.id, i.baseUrl, i.allowedAddresses])).toEqual([["sonarr", "http://192.168.1.20:8989", ["192.168.1.20"]]]);
  });

  it.each([
    ["an app that is not in the catalogue", { ...SONARR, id: "evil" }, "not in the catalogue"],
    ["an id that tries to leave the folder", { ...SONARR, id: "../sonarr" }, "not in the catalogue"],
    ["a LAN app without the addresses the owner confirmed", { ...SONARR, allowedAddresses: undefined }, "addresses"],
    ["an internet app over plain http", { ...SONARR, network: "internet" as const, allowedAddresses: undefined, baseUrl: "http://example.com" }, "https"],
    ["an address that is not a web address", { ...SONARR, baseUrl: "ftp://192.168.1.20" }, "http"],
    ["an address with a name and password in it", { ...SONARR, baseUrl: "http://user:pw@192.168.1.20:8989" }, "name or password"],
  ])("refuses %s", (_why, record, message) => {
    const { make } = rig();
    const store = make();
    const result = store.add(record as InstallRecord);
    expect(result).toMatchObject({ ok: false, error: expect.stringContaining(message) });
    expect(store.installs()).toEqual([]);
  });

  it("refuses to install the same app twice", () => {
    const { make } = rig();
    const store = make();
    store.add(SONARR);
    expect(store.add(SONARR)).toMatchObject({ ok: false, error: expect.stringContaining("already") });
  });

  it("turning off keeps the address but takes the app out of use; turning on brings it back", () => {
    const { make } = rig();
    const store = make();
    store.add(SONARR);
    expect(store.setEnabled("sonarr", false)).toEqual({ ok: true });
    expect(store.installs()).toEqual([]);
    expect(store.records()[0]).toMatchObject({ id: "sonarr", enabled: false, fixed: false });
    expect(make().installs()).toEqual([]);
    store.setEnabled("sonarr", true);
    expect(store.installs()).toHaveLength(1);
  });

  it("turning on again after turning off replaces the old record", () => {
    const { make } = rig();
    const store = make();
    store.add(SONARR);
    store.setEnabled("sonarr", false);
    expect(store.add({ ...SONARR, baseUrl: "http://192.168.1.22:8989", allowedAddresses: ["192.168.1.22"] })).toEqual({ ok: true });
    expect(store.records()).toHaveLength(1);
    expect(store.installs()[0]?.baseUrl).toBe("http://192.168.1.22:8989");
  });

  it("changes the address, and checks it with the same rules", () => {
    const { make } = rig();
    const store = make();
    store.add(SONARR);
    expect(store.update("sonarr", { baseUrl: "http://192.168.1.21:8989", allowedAddresses: ["192.168.1.21"] })).toEqual({ ok: true });
    expect(store.installs()[0]?.baseUrl).toBe("http://192.168.1.21:8989");
    expect(store.update("sonarr", { baseUrl: "http://192.168.1.21:8989", allowedAddresses: [] })).toMatchObject({ ok: false });
  });

  it("removes an app", () => {
    const { make } = rig();
    const store = make();
    store.add(SONARR);
    expect(store.remove("sonarr")).toEqual({ ok: true });
    expect(make().records()).toEqual([]);
  });

  it("apps pinned in the config are listed first and cannot be changed or removed from here", () => {
    const manifest = parseManifest(JSON.parse(readFileSync(join(CATALOGUE, "radarr.json"), "utf8")));
    if (!manifest.ok) throw new Error("radarr manifest");
    const { make } = rig([{ manifest: manifest.manifest, baseUrl: "http://192.168.1.20:7878", network: "lan", allowedAddresses: ["192.168.1.20"] }]);
    const store = make();
    store.add(SONARR);
    expect(store.installs().map((i) => i.manifest.id)).toEqual(["radarr", "sonarr"]);
    expect(store.records().map((r) => [r.id, r.fixed])).toEqual([["radarr", true], ["sonarr", false]]);
    for (const result of [store.remove("radarr"), store.setEnabled("radarr", false), store.update("radarr", { baseUrl: "http://10.0.0.1" })]) expect(result).toMatchObject({ ok: false, error: expect.stringContaining("config") });
    expect(store.add({ ...SONARR, id: "radarr" })).toMatchObject({ ok: false, error: expect.stringContaining("already") });
  });

  it("a damaged file means nothing from the Dashboard is on, and the file is kept aside", () => {
    const { file, make } = rig();
    writeFileSync(file, "{not json");
    expect(make().installs()).toEqual([]);
    expect(readFileSync(`${file}.damaged`, "utf8")).toBe("{not json");
  });

  it("an entry whose app left the catalogue is ignored, not fatal", () => {
    const { file, make } = rig();
    writeFileSync(file, JSON.stringify({ installed: [{ ...SONARR, id: "gone" }, SONARR] }));
    expect(make().installs().map((i) => i.manifest.id)).toEqual(["sonarr"]);
  });
});
