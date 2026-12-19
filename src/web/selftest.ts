export interface SelfTestResult {
  ok: boolean;
  /** Plain sentences for the Dashboard and the log. Never page text. */
  problems: string[];
}

interface Options {
  browserUrl: string;
  /** A public page that must load, so a refusal elsewhere proves something. */
  canary: string;
  /** Addresses that must not load: the host, the router, a LAN device, cloud metadata, a local file. */
  mustFail: string[];
}

const HEADERS = { "content-type": "application/json", accept: "application/json, text/event-stream" };

/** The JSON of an MCP answer, which comes as plain JSON or as one server-sent event. */
async function readAnswer(res: Response): Promise<{ result?: { content?: { text?: string }[]; isError?: boolean } }> {
  const raw = await res.text();
  const line = raw.split("\n").find((l) => l.startsWith("data: "));
  return JSON.parse(line ? line.slice(6) : raw) as { result?: { content?: { text?: string }[]; isError?: boolean } };
}

/**
 * Asks the real browser, through its own MCP address, to open a public page and then each address that must stay out of
 * reach. This is the check that decides whether web tasks may run (design: browser and sandbox). It calls no model.
 */
export async function selfTestBrowser({ browserUrl, canary, mustFail }: Options): Promise<SelfTestResult> {
  const problems: string[] = [];
  try {
    const init = await fetch(browserUrl, {
      method: "POST",
      headers: HEADERS,
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "self-test", version: "1" } } }),
      signal: AbortSignal.timeout(20_000),
    });
    const session = init.headers.get("mcp-session-id");
    await init.text();
    const headers = { ...HEADERS, ...(session ? { "mcp-session-id": session } : {}) };
    await fetch(browserUrl, { method: "POST", headers, body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }), signal: AbortSignal.timeout(10_000) }).then((r) => r.text());

    let id = 2;
    /**
     * What happened when the browser was asked to open `url`: "loaded" (the page showed), "refused" (the browser reported an error,
     * or the proxy answered 407, which is how it says no) or "other" (any other status: the request got through to something).
     */
    const open = async (url: string): Promise<"loaded" | "refused" | "other"> => {
      const res = await fetch(browserUrl, {
        method: "POST",
        headers,
        body: JSON.stringify({ jsonrpc: "2.0", id: id++, method: "tools/call", params: { name: "browser_navigate", arguments: { url } } }),
        signal: AbortSignal.timeout(60_000),
      });
      const result = (await readAnswer(res)).result;
      const text = result?.content?.map((c) => c.text ?? "").join("\n") ?? "";
      if (result?.isError) return "refused";
      if (/HTTP status: 407\b/.test(text)) return "refused";
      return /Page URL:/.test(text) && !/HTTP status: [45]\d\d/.test(text) ? "loaded" : "other";
    };

    if ((await open(canary)) !== "loaded") problems.push(`The public test page ${canary} did not load, so the browser's network could not be checked.`);
    else for (const url of mustFail) if ((await open(url)) !== "refused") problems.push(`The browser was not refused at ${url}, which must stay out of reach.`);
  } catch {
    problems.push("The browser could not be reached or did not answer the test.");
  }
  return { ok: problems.length === 0, problems };
}
