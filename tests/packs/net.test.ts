import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { createHttpClient } from "../../src/packs/net.ts";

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

  it("gives up on a service that never answers", async () => {
    const port = await serve(() => {});
    const call = createHttpClient({ timeoutMs: 200 })({ method: "GET", url: new URL(`http://h.invalid:${port}/`), address: "127.0.0.1", headers: {} });
    await expect(call).rejects.toThrow();
  });
});
