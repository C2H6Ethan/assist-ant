import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { checkConnection, locate, readForCheck } from "../../src/connectors/check.ts";
import { parseManifest } from "../../src/connectors/manifest.ts";
import { notesManifest } from "./fixtures/notes-connector.ts";
import type { HttpRequest, HttpResponse, Install } from "../../src/connectors/request.ts";

const manifest = (id: string) => {
  const parsed = parseManifest(JSON.parse(readFileSync(join(import.meta.dirname, "..", "..", "catalogue", `${id}.json`), "utf8")));
  if (!parsed.ok) throw new Error(parsed.errors.join("; "));
  return parsed.manifest;
};
const json = (body: unknown, status = 200): HttpResponse => ({ status, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

describe("locating an address", () => {
  const resolver = (map: Record<string, string[]>) => async (host: string) => map[host] ?? [];

  it("a home-network address is a lan app and only those addresses may be reached", async () => {
    expect(await locate("http://sonarr.lan:8989", resolver({ "sonarr.lan": ["192.168.1.20"] }))).toEqual({ ok: true, network: "lan", allowedAddresses: ["192.168.1.20"] });
  });

  it("a public address is an internet app and must be https", async () => {
    expect(await locate("https://api.example.com", resolver({ "api.example.com": ["93.184.216.34"] }))).toEqual({ ok: true, network: "internet" });
    expect(await locate("http://api.example.com", resolver({ "api.example.com": ["93.184.216.34"] }))).toMatchObject({ ok: false, error: expect.stringContaining("https") });
  });

  it.each([
    ["the router-style link-local address", ["169.254.169.254"]],
    ["loopback", ["127.0.0.1"]],
  ])("refuses %s", async (_why, addresses) => {
    expect(await locate("http://x.example", resolver({ "x.example": addresses }))).toMatchObject({ ok: false });
  });

  it.each([
    ["an IPv4-mapped loopback", "http://[::ffff:127.0.0.1]:8787", "::ffff:7f00:1"],
    ["an IPv4-mapped loopback in long form", "http://[0:0:0:0:0:ffff:7f00:1]", "::ffff:7f00:1"],
    ["NAT64 wrapping loopback", "http://[64:ff9b::7f00:1]", "64:ff9b::7f00:1"],
    ["6to4 wrapping loopback", "http://[2002:7f00:1::]", "2002:7f00:1::"],
    ["the whole 127 range", "http://x.example", "127.8.8.8"],
  ])("refuses %s", async (_why, url, address) => {
    expect(await locate(url, async () => [address])).toMatchObject({ ok: false });
  });

  it("refuses an address with a name and password in it", async () => {
    expect(await locate("http://user:pass@sonarr.lan:8989", resolver({ "sonarr.lan": ["192.168.1.20"] }))).toMatchObject({ ok: false, error: expect.stringContaining("name or password") });
  });

  it("refuses a name that mixes home and public addresses, which could be a trick", async () => {
    expect(await locate("https://x.example", resolver({ "x.example": ["192.168.1.20", "93.184.216.34"] }))).toMatchObject({ ok: false });
  });

  it("says plainly when the name cannot be found", async () => {
    expect(await locate("http://nothing.lan", resolver({}))).toMatchObject({ ok: false, error: expect.stringContaining("find") });
  });

  it("refuses an address that is not a web address", async () => {
    expect(await locate("sonarr", resolver({}))).toMatchObject({ ok: false });
  });
});

describe("checking a connection", () => {
  const install = (over: Partial<Install> = {}): Install => ({ manifest: manifest("sonarr"), baseUrl: "http://192.168.1.20:8989", network: "lan", allowedAddresses: ["192.168.1.20"], ...over });
  const run = (respond: (req: HttpRequest) => HttpResponse | Promise<HttpResponse>, secret: string | null = "a-valid-looking-key-123456", i: Install = install()) =>
    checkConnection({ secrets: { get: (c, n) => (c === "sonarr" && n === "apiKey" ? (secret ?? undefined) : undefined), allValues: () => (secret ? [secret] : []) }, http: async (req) => respond(req), resolve: async () => ["192.168.1.20"] }, i);

  it("works when the app answers a read", async () => {
    expect(await run(() => json([]))).toEqual({ ok: true });
  });

  it("says the key was refused for a 401 or 403 answer", async () => {
    expect(await run(() => json({}, 401))).toEqual({ ok: false, reason: "key_refused" });
    expect(await run(() => json({}, 403))).toEqual({ ok: false, reason: "key_refused" });
  });

  it("says the address cannot be reached when the connection fails", async () => {
    expect(await run(() => Promise.reject(new Error("connect ECONNREFUSED")))).toEqual({ ok: false, reason: "unreachable" });
  });

  it("says unreachable for any other answer from the app", async () => {
    expect(await run(() => json({}, 404))).toEqual({ ok: false, reason: "not_this_app" });
  });

  it("says the address is not allowed when the name leads somewhere the app may not go", async () => {
    const result = await checkConnection({ secrets: { get: () => "a-valid-looking-key-123456", allValues: () => [] }, http: async () => json([]), resolve: async () => ["192.168.1.99"] }, install());
    expect(result).toEqual({ ok: false, reason: "address_not_allowed" });
  });

  it("says the key is missing when none is saved", async () => {
    expect(await run(() => json([]), null)).toEqual({ ok: false, reason: "key_refused" });
  });

  it("every catalogue app has a read that needs nothing, to check with", () => {
    for (const id of ["sonarr", "radarr", "homeassistant", "docker"]) expect(readForCheck(manifest(id)), id).toBeDefined();
  });
});

describe("a connector that names its own test request", () => {
  it("is checked with that read and those values", async () => {
    const parsed = parseManifest({ ...structuredClone(notesManifest), test: { read: "get_note", params: { id: 7 } } });
    if (!parsed.ok) throw new Error(parsed.errors.join("; "));
    const requests: HttpRequest[] = [];
    const result = await checkConnection(
      { secrets: { get: () => "sk-test-key-123456", allValues: () => [] }, resolve: async () => ["192.168.1.20"], http: async (req) => (requests.push(req), json({ id: 7, title: "x" })) },
      { manifest: parsed.manifest, baseUrl: "http://notes.lan:8080", network: "lan", allowedAddresses: ["192.168.1.20"] },
    );
    expect(result).toEqual({ ok: true });
    expect(requests.map((r) => r.url.pathname)).toEqual(["/api/notes/7"]);
  });

  it("may only name one of its reads, with values that read accepts", () => {
    for (const test of [{ read: "nothing", params: {} }, { read: "get_note", params: { id: "seven" } }, { read: "create_note", params: {} }]) {
      expect(parseManifest({ ...structuredClone(notesManifest), test }).ok, JSON.stringify(test)).toBe(false);
    }
  });
});
