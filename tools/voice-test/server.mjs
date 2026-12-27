// Records the test sentences from your laptop's microphone into tools/voice-test/clips/ (never committed). Temporary tool.
// Run: node tools/voice-test/server.mjs   then open http://localhost:8799
import { Buffer } from "node:buffer";
import { createServer } from "node:http";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { SENTENCES } from "./sentences.mjs";

const dir = new URL("./clips/", import.meta.url);
mkdirSync(dir, { recursive: true });
writeFileSync(new URL("sentences.json", dir), JSON.stringify(SENTENCES));
const page = readFileSync(new URL("./page.html", import.meta.url), "utf8");
const name = (n) => String(n).padStart(2, "0") + ".wav";

createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  const clip = url.pathname.match(/^\/clip\/(\d+)$/);
  const n = clip ? Number(clip[1]) : -1;
  if (clip && (n < 0 || n >= SENTENCES.length)) return res.writeHead(404).end();
  if (req.method === "GET" && url.pathname === "/") return res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(page);
  if (req.method === "GET" && url.pathname === "/state") {
    const done = readdirSync(dir).filter((f) => f.endsWith(".wav")).map((f) => Number(f.slice(0, 2)));
    return res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ sentences: SENTENCES, done }));
  }
  if (req.method === "GET" && clip) {
    const file = new URL(name(n), dir);
    return existsSync(file) ? res.writeHead(200, { "content-type": "audio/wav" }).end(readFileSync(file)) : res.writeHead(404).end();
  }
  if (req.method === "PUT" && clip) {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > 2_000_000) return res.writeHead(413).end();
      chunks.push(chunk);
    }
    writeFileSync(new URL(name(n), dir), Buffer.concat(chunks));
    return res.writeHead(204).end();
  }
  res.writeHead(404).end();
}).listen(8799, "127.0.0.1", () => console.log("Open http://localhost:8799 and read the sentences. Clips go to tools/voice-test/clips/."));
