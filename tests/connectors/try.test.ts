import { describe, expect, it } from "vitest";
import { tryReads } from "../../src/connectors/check.ts";
import { parseManifest } from "../../src/connectors/manifest.ts";
import type { HttpRequest } from "../../src/connectors/request.ts";
import { notesManifest } from "./fixtures/notes-connector.ts";

type Raw = { reads: { id: string; example?: Record<string, unknown> }[] };
const getNote = (raw: Raw) => raw.reads.find((r) => r.id === "get_note")!;

const manifest = (change: (m: Raw) => void = () => {}) => {
  const raw = structuredClone(notesManifest) as unknown as Raw;
  change(raw);
  const parsed = parseManifest(raw);
  if (!parsed.ok) throw new Error(parsed.errors.join("; "));
  return parsed.manifest;
};

const run = async (m: ReturnType<typeof manifest>, status: (path: string) => number) => {
  const requests: HttpRequest[] = [];
  const failed = await tryReads(
    {
      secrets: { get: () => "sk-test-key-123456", allValues: () => [] },
      resolve: async () => ["192.168.1.20"],
      http: async (req) => (requests.push(req), { status: status(req.url.pathname), headers: { "content-type": "application/json" }, body: "{}" }),
    },
    { manifest: m, baseUrl: "http://notes.lan:8080", network: "lan", allowedAddresses: ["192.168.1.20"] },
  );
  return { failed, requests };
};

describe("trying every look-up", () => {
  it("uses the example values, asks only with GET, and names what did not work", async () => {
    const m = manifest((raw) => (getNote(raw).example = { id: 7 }));
    const { failed, requests } = await run(m, (path) => (path === "/api/notes/7" ? 500 : 200));
    expect(failed.map((f) => f.id)).toEqual(["get_note"]);
    expect(requests.every((r) => r.method === "GET")).toBe(true);
    expect(requests.length).toBe(5); // the two that need values and have no example are left out
    expect(failed[0]!.problem).toContain("500");
  });

  it("leaves out a look-up that needs values and has no example", async () => {
    const { failed, requests } = await run(manifest(), () => 200);
    expect(failed).toEqual([]);
    expect(requests.some((r) => r.url.pathname.startsWith("/api/notes/"))).toBe(false);
  });

  it("refuses an example the look-up would not accept", () => {
    const raw = structuredClone(notesManifest) as unknown as Raw;
    getNote(raw).example = { id: "seven" };
    expect(parseManifest(raw).ok).toBe(false);
  });
});
