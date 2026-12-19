import { describe, expect, it } from "vitest";
import { parseManifest } from "../../src/packs/manifest.ts";
import { notesManifest } from "./fixtures/notes-pack.ts";

describe("parseManifest", () => {
  it("accepts a valid pack and returns it with its read operations", () => {
    const result = parseManifest(structuredClone(notesManifest));
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.manifest.reads.map((r) => r.id)).toEqual(["get_note", "search_notes", "get_note_by_slug", "list_items", "get_comments", "get_settings"]);
  });

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  type Loose = Record<string, any>; // a test edits a manifest in ways the types forbid
  const bad = (change: (m: Loose) => void) => {
    const m = structuredClone(notesManifest) as Loose;
    change(m);
    return parseManifest(m);
  };

  it("refuses a read operation that is not a GET", () => {
    expect(bad((m) => (m.reads[0].method = "DELETE")).ok).toBe(false);
  });

  it("refuses keys it does not know (a pack cannot smuggle in extra powers)", () => {
    expect(bad((m) => (m.writes = [])).ok).toBe(false);
    expect(bad((m) => (m.reads[0].followRedirects = true)).ok).toBe(false);
  });

  it("refuses a path that climbs out or carries a query string", () => {
    expect(bad((m) => (m.reads[0].path = "/api/../admin/{id}")).ok).toBe(false);
    expect(bad((m) => (m.reads[0].path = "/api/notes/{id}?admin=1")).ok).toBe(false);
  });

  it("refuses an auth secret that the pack does not declare", () => {
    expect(bad((m) => (m.auth.secret = "otherKey")).ok).toBe(false);
  });

  it("refuses a path placeholder with no matching path parameter, and the reverse", () => {
    expect(bad((m) => (m.reads[0].path = "/api/notes/{noteId}")).ok).toBe(false);
    expect(bad((m) => (m.reads[0].path = "/api/notes")).ok).toBe(false);
  });

  it("refuses a duplicate operation id", () => {
    expect(bad((m) => (m.reads[1].id = "get_note")).ok).toBe(false);
  });

  it("refuses a path that starts with // (it would mean another host)", () => {
    expect(bad((m) => (m.reads[2].path = "//evil.example/api/{slug}")).ok).toBe(false);
    expect(bad((m) => (m.reads[1].path = "//evil.example/api")).ok).toBe(false);
  });

  it("refuses an auth header name that could break the request", () => {
    for (const name of ["Host", "Content-Length", "Transfer-Encoding", "Connection", "X Bad", "X-A\r\nB"]) {
      expect(bad((m) => (m.auth.name = name)).ok).toBe(false);
    }
  });
});
