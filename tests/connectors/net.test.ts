import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { createHttpClient } from "../../src/connectors/net.ts";

describe("createHttpClient", () => {
  let server: Server | undefined;
  afterEach(() => new Promise<void>((r) => (server ? server.close(() => r()) : r())));

  const serve = async (handler: Parameters<typeof createServer>[1]) => {
    server = createServer(handler);
    await new Promise<void>((r) => server!.listen(0, "127.0.0.1", r));
    return (server.address() as AddressInfo).port;
  };

  it("connects to the address it was given, not to whatever the name would resolve to", async () => {
    let hostHeader = "";
    const port = await serve((req, res) => {
      hostHeader = String(req.headers.host);
      res.setHeader("content-type", "application/json");
      res.end('{"ok":true}');
    });
    const http = createHttpClient();
    // the name does not exist in DNS; only the pinned address makes this work
    const response = await http({
      method: "GET",
      url: new URL(`http://no-such-host.invalid:${port}/x?y=1`),
      address: "127.0.0.1",
      headers: { "X-Test": "1" },
    });
    expect(response).toMatchObject({ status: 200, body: '{"ok":true}' });
    expect(hostHeader).toBe(`no-such-host.invalid:${port}`);
  });

  it("sends the method and the JSON body of a write", async () => {
    let seen = { method: "", type: "", body: "" };
    const port = await serve((req, res) => {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        seen = { method: req.method ?? "", type: String(req.headers["content-type"]), body };
        res.end("{}");
      });
    });
    await createHttpClient()({
      method: "POST",
      url: new URL(`http://h.invalid:${port}/api/notes`),
      address: "127.0.0.1",
      headers: { "content-type": "application/json" },
      body: '{"title":"Milk"}',
    });
    expect(seen).toEqual({ method: "POST", type: "application/json", body: '{"title":"Milk"}' });
  });

  it("does not follow a redirect and returns its status", async () => {
    const port = await serve((_req, res) => {
      res.statusCode = 302;
      res.setHeader("location", "http://169.254.169.254/");
      res.end();
    });
    const response = await createHttpClient()({ method: "GET", url: new URL(`http://h.invalid:${port}/`), address: "127.0.0.1", headers: {} });
    expect(response.status).toBe(302);
  });

  it("stops reading a huge answer instead of filling memory", async () => {
    const port = await serve((_req, res) => {
      res.write("x".repeat(2_000_000));
      res.end("y".repeat(2_000_000));
    });
    const response = await createHttpClient({ maxBodyBytes: 100_000 })({ method: "GET", url: new URL(`http://h.invalid:${port}/`), address: "127.0.0.1", headers: {} });
    expect(response.body.length).toBeLessThanOrEqual(100_000);
  });

  it("waits longer when the request asks for a longer time limit", async () => {
    const port = await serve((_req, res) => setTimeout(() => res.end("{}"), 400));
    const client = createHttpClient({ timeoutMs: 100 });
    const url = new URL(`http://h.invalid:${port}/slow`);
    await expect(client({ method: "GET", url, address: "127.0.0.1", headers: {} })).rejects.toThrow();
    await expect(client({ method: "GET", url, address: "127.0.0.1", headers: {}, timeoutMs: 3000 })).resolves.toMatchObject({ status: 200 });
  });

  it("gives up on a service that never answers", async () => {
    const port = await serve(() => {});
    const call = createHttpClient({ timeoutMs: 200 })({ method: "GET", url: new URL(`http://h.invalid:${port}/`), address: "127.0.0.1", headers: {} });
    await expect(call).rejects.toThrow();
  });
});
