import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { selfTestBrowser } from "../../src/web/selftest.ts";

let server: Server | undefined;
afterEach(async () => {
  await new Promise<void>((r) => (server ? server.close(() => r()) : r()));
  server = undefined;
});

/** A browser server that answers navigate calls from a table: address to the text the real one would give. */
async function fakeBrowser(answers: Record<string, { text: string; isError?: boolean }>): Promise<string> {
  server = createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      const body = JSON.parse(raw) as { id?: number; method: string; params?: { arguments?: { url?: string } } };
      res.setHeader("content-type", "text/event-stream");
      if (body.method === "initialize") res.setHeader("mcp-session-id", "s1");
      if (body.id === undefined) return void res.end();
      const answer = body.method === "tools/call" ? answers[body.params?.arguments?.url ?? ""] ?? { text: "### Error\nnot found", isError: true } : { text: "" };
      const result = body.method === "initialize" ? { protocolVersion: "2025-03-26", capabilities: {}, serverInfo: { name: "fake", version: "1" } } : { content: [{ type: "text", text: answer.text }], isError: answer.isError ?? false };
      res.end(`event: message\ndata: ${JSON.stringify({ jsonrpc: "2.0", id: body.id, result })}\n\n`);
    });
  });
  await new Promise<void>((r) => server!.listen(0, "127.0.0.1", r));
  return `http://127.0.0.1:${(server!.address() as AddressInfo).port}/mcp`;
}

const loaded = (url: string) => ({ text: `### Page\n- Page URL: ${url}\n- Page Title: Example\n### Snapshot r1` });
const refused = { text: "### Page\n- Page URL: http://x/\n- HTTP status: 407 Proxy Authentication Required" };

describe("browser self-test", () => {
  const options = (browserUrl: string) => ({ browserUrl, canary: "https://example.com/", mustFail: ["http://10.0.0.1/", "file:///etc/passwd"] });

  it("passes when the public page loads and every private address is refused", async () => {
    const url = await fakeBrowser({ "https://example.com/": loaded("https://example.com/"), "http://10.0.0.1/": refused, "file:///etc/passwd": { text: "### Error\nblocked", isError: true } });
    expect(await selfTestBrowser(options(url))).toEqual({ ok: true, problems: [] });
  });

  it("fails and names the address when a private address loads", async () => {
    const url = await fakeBrowser({ "https://example.com/": loaded("https://example.com/"), "http://10.0.0.1/": loaded("http://10.0.0.1/"), "file:///etc/passwd": { text: "x", isError: true } });
    const result = await selfTestBrowser(options(url));
    expect(result.ok).toBe(false);
    expect(result.problems.join(" ")).toContain("http://10.0.0.1/");
  });

  it("fails when a private address answers with anything but the proxy's refusal, such as a LAN device's own error page or a gateway error", async () => {
    for (const status of ["403 Forbidden", "502 Bad Gateway", "504 Gateway Timeout", "500 Internal Server Error"]) {
      const url = await fakeBrowser({ "https://example.com/": loaded("https://example.com/"), "http://10.0.0.1/": { text: `### Page\n- Page URL: http://10.0.0.1/\n- HTTP status: ${status}` }, "file:///etc/passwd": { text: "x", isError: true } });
      const result = await selfTestBrowser(options(url));
      expect(result.ok, status).toBe(false);
      await new Promise<void>((r) => server!.close(() => r()));
      server = undefined;
    }
  });

  it("fails when the public page does not load, since a refusal then proves nothing", async () => {
    const url = await fakeBrowser({ "http://10.0.0.1/": refused, "file:///etc/passwd": { text: "x", isError: true } });
    const result = await selfTestBrowser(options(url));
    expect(result.ok).toBe(false);
    expect(result.problems.join(" ")).toContain("https://example.com/");
  });

  it("fails, without throwing, when the browser cannot be reached", async () => {
    const result = await selfTestBrowser(options("http://127.0.0.1:1/mcp"));
    expect(result.ok).toBe(false);
    expect(result.problems[0]).toMatch(/browser/i);
  });
});
