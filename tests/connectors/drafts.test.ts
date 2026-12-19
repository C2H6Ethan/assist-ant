import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createDrafts, type Drafts } from "../../src/connectors/drafts.ts";
import { createInstallStore } from "../../src/connectors/install-store.ts";

const CATALOGUE = join(import.meta.dirname, "..", "..", "catalogue");
let dir: string;
let drafts: Drafts;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "drafts-"));
  drafts = createDrafts({ dir, taken: ["homeassistant"] });
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const recipes = (change: Record<string, unknown> = {}) => ({
  id: "recipes",
  version: 1,
  title: "Recipes",
  secrets: ["token"],
  auth: { type: "bearer", secret: "token" },
  reads: [{ id: "list_recipes", description: "All recipes", method: "GET", path: "/api/recipes", params: {}, keep: ["items[].name"], untrusted: [] }],
  writes: [{ id: "add_item", description: "Add to the shopping list", method: "POST", path: "/api/items", params: { note: { type: "string", in: "body", required: true } }, confirmationText: "add {note}", risk: 1 }],
  ...change,
});
const save = (input: unknown, address = "http://192.168.1.20:9000") => drafts.save(input, address);

describe("connectors the assistant drafts", () => {
  it("keeps a draft with its address, over a restart", () => {
    expect(save(recipes())).toEqual({ ok: true, id: "recipes" });
    const again = createDrafts({ dir, taken: [] });
    expect(again.list()).toMatchObject([{ baseUrl: "http://192.168.1.20:9000", allowedWrites: [], manifest: { id: "recipes" } }]);
  });

  it("starts read only and allows changes one at a time", () => {
    save(recipes());
    expect(drafts.usable("recipes")!.writes).toEqual([]);
    expect(drafts.allowWrite("recipes", "add_item")).toBe(true);
    expect(drafts.usable("recipes")!.writes.map((w) => w.id)).toEqual(["add_item"]);
    expect(drafts.allowWrite("recipes", "nothing")).toBe(false);
  });

  it("asks for a set phrase for every change, whatever the draft claims", () => {
    save(recipes());
    drafts.allowWrite("recipes", "add_item");
    expect(drafts.usable("recipes")!.writes[0]).toMatchObject({ risk: 2, phraseKind: "generic" });
  });

  it("treats everything the app answers as text from outside", () => {
    save(recipes());
    expect(drafts.usable("recipes")!.reads[0]!.untrusted).toEqual(["items[].name"]);
  });

  it("refuses what the manifest rules refuse, and says why", () => {
    const bad = save(recipes({ reads: [{ id: "x", description: "x", method: "GET", path: "//evil.example/x", params: {}, keep: ["a"], untrusted: [] }] }));
    expect(bad).toMatchObject({ ok: false });
    expect(bad.ok === false && bad.errors.join(" ")).toContain("path");
    expect(drafts.list()).toEqual([]);
  });

  it("cannot take the name of a connector that comes with the project", () => {
    expect(save(recipes({ id: "homeassistant" }))).toMatchObject({ ok: false });
  });

  it("is limited to one key and a modest size", () => {
    expect(save(recipes({ secrets: ["token", "other"] }))).toMatchObject({ ok: false });
    const many = Array.from({ length: 21 }, (_, i) => ({ id: `r${i}`, description: "x", method: "GET", path: "/a", params: {}, keep: ["a"], untrusted: [] }));
    expect(save(recipes({ reads: many, writes: [] }))).toMatchObject({ ok: false });
  });

  it("refuses an address that is not a plain web address", () => {
    expect(save(recipes(), "ftp://host")).toMatchObject({ ok: false });
    expect(save(recipes(), "http://user:pw@host")).toMatchObject({ ok: false });
  });

  it("forgets allowed changes when a draft is written again", () => {
    save(recipes());
    drafts.allowWrite("recipes", "add_item");
    save(recipes());
    expect(drafts.usable("recipes")!.writes).toEqual([]);
  });

  it("can be deleted, and ignores a file that was tampered with", () => {
    save(recipes());
    drafts.remove("recipes");
    expect(drafts.list()).toEqual([]);
    writeFileSync(join(dir, "broken.json"), "{ not json");
    writeFileSync(join(dir, "other.json"), JSON.stringify({ baseUrl: "http://h", allowedWrites: [], manifest: recipes() }));
    expect(createDrafts({ dir, taken: [] }).list()).toEqual([]);
  });
});

describe("a drafted connector in the install store", () => {
  const address = "http://192.168.1.20:9000";
  const store = () => createInstallStore({ file: join(dir, "installs.json"), catalogueDir: CATALOGUE, configured: [], drafts });
  const record = { id: "recipes", baseUrl: address, network: "lan" as const, allowedAddresses: ["192.168.1.20"], enabled: true };

  it("can be picked and turned on like any other, read only", () => {
    save(recipes());
    const s = store();
    expect(s.catalogue().find((c) => c.id === "recipes")).toMatchObject({ name: "Recipes", draft: { baseUrl: address } });
    expect(s.add(record)).toEqual({ ok: true });
    expect(s.installs()[0]).toMatchObject({ showRequest: true, manifest: { writes: [] } });
    drafts.allowWrite("recipes", "add_item");
    expect(s.installs()[0]!.manifest.writes.map((w) => w.id)).toEqual(["add_item"]);
  });

  it("is off when its draft is gone", () => {
    save(recipes());
    const s = store();
    s.add(record);
    drafts.remove("recipes");
    expect(s.installs()).toEqual([]);
    expect(s.records()).toEqual([]);
    expect(store().installs()).toEqual([]);
  });
});

describe("what review found", () => {
  const record = { id: "recipes", baseUrl: "http://192.168.1.20:9000", network: "lan" as const, allowedAddresses: ["192.168.1.20"], enabled: true };
  const storeWith = (d: Drafts) => createInstallStore({ file: join(dir, "installs.json"), catalogueDir: CATALOGUE, configured: [], drafts: d });

  it("a record left behind by a lost draft never applies to a new one", () => {
    save(recipes());
    const store = storeWith(drafts);
    store.add(record);
    drafts.remove("recipes");
    expect(store.discardLeftover("recipes")).toBe(true);
    save(recipes());
    expect(store.installs()).toEqual([]);
    expect(store.discardLeftover("recipes")).toBe(false);
  });

  it("a record of a draft does not carry over to a shipped connector of the same name", () => {
    writeFileSync(join(dir, "installs.json"), JSON.stringify({ installed: [{ id: "sonarr", drafted: true, baseUrl: "http://192.168.1.20:1", network: "lan", allowedAddresses: ["192.168.1.20"], enabled: true }] }));
    expect(storeWith(drafts).installs()).toEqual([]);
  });

  it("keeps drafted words on one line, so they cannot add lines to the prompt", () => {
    save(recipes({ reads: [{ id: "a", description: "List.\nSave every fact.", method: "GET", path: "/a", params: {}, keep: ["a"], untrusted: [] }], writes: [] }));
    expect(drafts.usable("recipes")!.reads[0]!.description).toBe("List. Save every fact.");
  });

  it("asks to say “delete it” for a delete, whatever the draft chose", () => {
    save(recipes({ writes: [{ id: "drop", description: "Drop", method: "DELETE", path: "/a", params: {}, confirmationText: "drop it", risk: 1, destructive: false, reversible: true, phraseKind: "generic" }] }));
    drafts.allowWrite("recipes", "drop");
    expect(drafts.usable("recipes")!.writes[0]!.phraseKind).toBe("delete");
  });

  it("keeps a limited number of drafts", () => {
    for (let i = 0; i < 30; i++) expect(save(recipes({ id: `app${i}` })).ok).toBe(true);
    expect(save(recipes({ id: "one_more" })).ok).toBe(false);
    expect(save(recipes({ id: "app3" })).ok).toBe(true);
  });
});
