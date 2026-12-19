import { mkdtempSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createFileSecretStore } from "../../src/secrets/store.ts";

const freshDir = () => mkdtempSync(join(tmpdir(), "secrets-"));

describe("file secret store", () => {
  it("stores a secret and gives it back", () => {
    const store = createFileSecretStore(freshDir());
    store.set("notes", "apiKey", "sk-abc-1234");
    expect(store.get("notes", "apiKey")).toBe("sk-abc-1234");
  });

  it("returns undefined for a secret that was never set", () => {
    expect(createFileSecretStore(freshDir()).get("notes", "apiKey")).toBeUndefined();
  });

  it("keeps secrets per connector", () => {
    const store = createFileSecretStore(freshDir());
    store.set("notes", "apiKey", "value-one-111");
    store.set("calendar", "apiKey", "value-two-222");
    expect([store.get("notes", "apiKey"), store.get("calendar", "apiKey")]).toEqual(["value-one-111", "value-two-222"]);
  });

  it("writes files only the owner can read, and the folder too", () => {
    const dir = freshDir();
    createFileSecretStore(dir).set("notes", "apiKey", "value-x-xxxxx");
    const [file] = readdirSync(dir);
    expect(statSync(join(dir, file!)).mode & 0o777).toBe(0o600);
    expect(statSync(dir).mode & 0o777).toBe(0o700);
  });

  it("replaces a secret, and removes it", () => {
    const store = createFileSecretStore(freshDir());
    store.set("notes", "apiKey", "value-old-000");
    store.set("notes", "apiKey", "value-new-999");
    expect(store.get("notes", "apiKey")).toBe("value-new-999");
    store.remove("notes", "apiKey");
    expect(store.get("notes", "apiKey")).toBeUndefined();
  });

  it("removes every secret of a connector when the connector is removed", () => {
    const store = createFileSecretStore(freshDir());
    store.set("notes", "apiKey", "value-aaaaaa");
    store.set("notes", "other", "value-bbbbbb");
    store.set("calendar", "apiKey", "value-cccccc");
    store.removeConnector("notes");
    expect([store.get("notes", "apiKey"), store.get("notes", "other"), store.get("calendar", "apiKey")]).toEqual([undefined, undefined, "value-cccccc"]);
  });

  it("refuses names that could reach another file", () => {
    const dir = freshDir();
    const store = createFileSecretStore(dir);
    writeFileSync(join(dir, "..", "outside-secret"), "do not read");
    expect(() => store.get("../outside-secret", "x")).toThrow();
    expect(() => store.set("notes", "../x", "v")).toThrow();
    expect(() => store.get("notes", "a/b")).toThrow();
  });

  it("shows only the last four characters as a hint for the dashboard", () => {
    const store = createFileSecretStore(freshDir());
    store.set("notes", "apiKey", "sk-abc-12345678");
    expect(store.hint("notes", "apiKey")).toBe("…5678");
    expect(store.hint("notes", "missing")).toBeUndefined();
  });

  it("lists the values of all secrets so other output can be scrubbed", () => {
    const store = createFileSecretStore(freshDir());
    store.set("notes", "apiKey", "aaaa1111");
    store.set("calendar", "token", "bbbb2222");
    expect(store.allValues().sort()).toEqual(["aaaa1111", "bbbb2222"]);
  });

  it("refuses a secret shorter than 8 characters (it could not be scrubbed from output safely)", () => {
    const store = createFileSecretStore(freshDir());
    expect(() => store.set("notes", "pin", "1234")).toThrow(/8/);
    expect(store.get("notes", "pin")).toBeUndefined();
  });
});
