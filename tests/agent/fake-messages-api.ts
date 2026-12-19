import { createServer } from "node:http";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

export type Turn =
  | { text: string }
  | { refuse: { status: number; type: string; headers?: Record<string, string> } }
  | { toolUse: { name: string; input: Record<string, unknown> } };

export type RecordedRequest = {
  path: string;
  body: Record<string, unknown>;
  /** The API key the caller sent, so tests can see which credential was used. */
  apiKey?: string | undefined;
  /** True when this request was answered from the script (a real conversation turn). */
  scripted: boolean;
};

export type FakeMessagesApi = {
  /** Value for ANTHROPIC_BASE_URL. */
  url: string;
  /** Every POST received, in order, including side requests. */
  requests: RecordedRequest[];
  /** Only the requests that consumed a scripted turn. */
  turnRequests: () => Record<string, unknown>[];
  close: () => Promise<void>;
};

function sse(res: ServerResponse, event: string, data: unknown): void {
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

function messageShell(model: string, id: string) {
  return {
    id,
    type: "message",
    role: "assistant",
    model,
    content: [] as unknown[],
    stop_reason: null,
    stop_sequence: null,
    usage: { input_tokens: 10, output_tokens: 1 },
  };
}

type Answer = Exclude<Turn, { refuse: unknown }>;

function streamTurn(res: ServerResponse, turn: Answer, model: string, n: number): void {
  res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
  sse(res, "message_start", { type: "message_start", message: messageShell(model, `msg_fake_${n}`) });
  if ("text" in turn) {
    sse(res, "content_block_start", {
      type: "content_block_start",
      index: 0,
      content_block: { type: "text", text: "" },
    });
    sse(res, "ping", { type: "ping" });
    sse(res, "content_block_delta", {
      type: "content_block_delta",
      index: 0,
      delta: { type: "text_delta", text: turn.text },
    });
  } else {
    sse(res, "content_block_start", {
      type: "content_block_start",
      index: 0,
      content_block: { type: "tool_use", id: `toolu_fake_${n}`, name: turn.toolUse.name, input: {} },
    });
    const json = JSON.stringify(turn.toolUse.input);
    const half = Math.ceil(json.length / 2);
    for (const part of [json.slice(0, half), json.slice(half)]) {
      sse(res, "content_block_delta", {
        type: "content_block_delta",
        index: 0,
        delta: { type: "input_json_delta", partial_json: part },
      });
    }
  }
  sse(res, "content_block_stop", { type: "content_block_stop", index: 0 });
  sse(res, "message_delta", {
    type: "message_delta",
    delta: { stop_reason: "text" in turn ? "end_turn" : "tool_use", stop_sequence: null },
    usage: { output_tokens: 5 },
  });
  sse(res, "message_stop", { type: "message_stop" });
  res.end();
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function parseBody(raw: string): Record<string, unknown> {
  try {
    return raw === "" ? {} : (JSON.parse(raw) as Record<string, unknown>);
  } catch {
    return {};
  }
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

/**
 * Starts a local server that speaks enough of POST /v1/messages (streaming) for the Claude
 * Agent SDK. Streaming requests that carry tools are conversation turns and consume the script;
 * other requests (count_tokens, non-streaming or tool-less side calls) get a harmless answer.
 */
export async function startFakeMessagesApi(script: Turn[]): Promise<FakeMessagesApi> {
  const requests: RecordedRequest[] = [];
  let next = 0;

  const server: Server = createServer((req, res) => {
    void (async () => {
      const raw = await readBody(req);
      const path = req.url ?? "";
      const body = parseBody(raw);
      if (req.method !== "POST") {
        sendJson(res, 404, { type: "error", error: { type: "not_found_error", message: path } });
        return;
      }
      if (path.startsWith("/v1/messages/count_tokens")) {
        requests.push({ path, body, scripted: false });
        sendJson(res, 200, { input_tokens: 1 });
        return;
      }
      if (path.startsWith("/v1/messages")) {
        const model = typeof body["model"] === "string" ? body["model"] : "fake";
        const hasTools = Array.isArray(body["tools"]) && body["tools"].length > 0;
        const isTurn = body["stream"] === true && hasTools;
        requests.push({ path, body, scripted: isTurn, apiKey: req.headers["x-api-key"] as string | undefined });
        if (isTurn) {
          const turn = script[next] ?? { text: "(fake api: script exhausted)" };
          next += 1;
          if ("refuse" in turn) {
            res.writeHead(turn.refuse.status, { "content-type": "application/json", "x-should-retry": "false", ...turn.refuse.headers });
            res.end(JSON.stringify({ type: "error", error: { type: turn.refuse.type, message: "refused" } }));
            return;
          }
          streamTurn(res, turn, model, next);
          return;
        }
        if (body["stream"] === true) {
          streamTurn(res, { text: "ok" }, model, 0);
          return;
        }
        sendJson(res, 200, {
          ...messageShell(model, "msg_fake_side"),
          content: [{ type: "text", text: "ok" }],
          stop_reason: "end_turn",
        });
        return;
      }
      requests.push({ path, body, scripted: false });
      sendJson(res, 200, {});
    })().catch(() => {
      res.statusCode = 500;
      res.end();
    });
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;

  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    turnRequests: () => requests.filter((r) => r.scripted).map((r) => r.body),
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
