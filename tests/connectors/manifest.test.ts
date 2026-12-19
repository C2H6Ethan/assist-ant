import { describe, expect, it } from "vitest";
import { parseManifest } from "../../src/connectors/manifest.ts";
import { notesManifest } from "./fixtures/notes-connector.ts";

describe("parseManifest", () => {
  it("accepts a valid connector and returns it with its read operations", () => {
    const result = parseManifest(structuredClone(notesManifest));
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.manifest.reads.map((r) => r.id)).toEqual(["list_colors", "get_note", "search_notes", "get_note_by_slug", "list_items", "get_comments", "get_settings"]);
  });

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  type Loose = Record<string, any>; // a test edits a manifest in ways the types forbid
  const bad = (change: (m: Loose) => void) => {
    const m = structuredClone(notesManifest) as Loose;
    change(m);
    return parseManifest(m);
  };

  it("refuses a read operation that is not a GET", () => {
    expect(bad((m) => (m.reads[1].method = "DELETE")).ok).toBe(false);
  });

  it("refuses keys it does not know (a connector cannot smuggle in extra powers)", () => {
    expect(bad((m) => (m.admin = true)).ok).toBe(false);
    expect(bad((m) => (m.reads[1].followRedirects = true)).ok).toBe(false);
  });

  it("refuses a path that climbs out or carries a query string", () => {
    expect(bad((m) => (m.reads[1].path = "/api/../admin/{id}")).ok).toBe(false);
    expect(bad((m) => (m.reads[1].path = "/api/notes/{id}?admin=1")).ok).toBe(false);
  });

  it("refuses an auth secret that the connector does not declare", () => {
    expect(bad((m) => (m.auth.secret = "otherKey")).ok).toBe(false);
  });

  it("refuses a path placeholder with no matching path parameter, and the reverse", () => {
    expect(bad((m) => (m.reads[1].path = "/api/notes/{noteId}")).ok).toBe(false);
    expect(bad((m) => (m.reads[1].path = "/api/notes")).ok).toBe(false);
  });

  it("refuses a duplicate operation id", () => {
    expect(bad((m) => (m.reads[2].id = "get_note")).ok).toBe(false);
  });

  it("refuses a path that starts with // (it would mean another host)", () => {
    expect(bad((m) => (m.reads[3].path = "//evil.example/api/{slug}")).ok).toBe(false);
    expect(bad((m) => (m.reads[2].path = "//evil.example/api")).ok).toBe(false);
  });

  it("refuses an auth header name that could break the request", () => {
    for (const name of ["Host", "Content-Length", "Transfer-Encoding", "Connection", "X Bad", "X-A\r\nB"]) {
      expect(bad((m) => (m.auth.name = name)).ok).toBe(false);
    }
  });

  describe("write operations", () => {
    it("lists them with their risk and phrase", () => {
      const r = parseManifest(structuredClone(notesManifest));
      expect(r.ok && r.manifest.writes.map((w) => [w.id, w.method, w.risk, w.destructive ?? false, w.phraseKind ?? null])).toEqual([
        ["create_note", "POST", 1, false, null],
        ["delete_note_keep_attachments", "DELETE", 1, false, null],
        ["delete_note_purge", "DELETE", 2, true, "delete"],
      ]);
    });
    it("refuses a write that is a GET, or has an unknown phrase kind", () => {
      expect(bad((m) => (m.writes[0].method = "GET")).ok).toBe(false);
      expect(bad((m) => (m.writes[2].phraseKind = "wipe it")).ok).toBe(false);
    });
    it("refuses a confirmationText that names something that does not exist", () => {
      expect(bad((m) => (m.writes[0].confirmationText = "create {nothing}")).ok).toBe(false);
      expect(bad((m) => (m.writes[0].confirmationText = "create {title.label}")).ok).toBe(false); // only checked params have labels
    });
    it("refuses a check that reads an operation the connector does not have, or checks an unknown parameter", () => {
      expect(bad((m) => (m.writes[0].checks[0].read = "nope")).ok).toBe(false);
      expect(bad((m) => (m.writes[0].checks[0].param = "ghost")).ok).toBe(false);
    });
    it("refuses a fixed value that is also a parameter the model could set", () => {
      expect(bad((m) => (m.writes[2].fixed.query = { purge: true, id: 1 })).ok).toBe(false);
      expect(bad((m) => (m.writes[0].fixed.body = { title: "x" })).ok).toBe(false);
    });
    it("refuses a destructive write that is not at least tier 2 or has no phrase", () => {
      expect(bad((m) => (m.writes[2].risk = 1)).ok).toBe(false);
      expect(bad((m) => delete m.writes[2].phraseKind).ok).toBe(false);
    });
    it("refuses two writes with the same id, or a write id equal to a read id", () => {
      expect(bad((m) => (m.writes[1].id = "create_note")).ok).toBe(false);
      expect(bad((m) => (m.writes[0].id = "get_note")).ok).toBe(false);
    });
  });

  describe("write rules added after the S5 review", () => {
    const write = (m: Loose, id: string) => (m["writes"] as Loose[]).find((w) => w["id"] === id) as Loose;
    it("refuses a parameter the confirmationText does not show", () => {
      const result = bad((m) => (write(m, "create_note").params.content = { type: "string", in: "body", maxLength: 50 }));
      expect(result.ok === false && result.errors.join()).toContain('"content" is not shown');
    });
    it("refuses a DELETE that is neither destructive nor marked reversible", () => {
      const result = bad((m) => delete write(m, "delete_note_keep_attachments").reversible);
      expect(result.ok === false && result.errors.join()).toContain("DELETE must be destructive");
    });
    it("refuses a DELETE with a body", () => {
      expect(bad((m) => (write(m, "delete_note_purge").fixed.body = { x: 1 })).ok).toBe(false);
    });
    it("refuses a fixed value that differs from a parameter only in letter case", () => {
      expect(bad((m) => (write(m, "create_note").fixed.body.TITLE = "x")).ok).toBe(false);
    });
  });
});
