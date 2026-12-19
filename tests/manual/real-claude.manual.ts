// A manual check, not part of `npm test`: the whole app with the REAL Claude (your token file) and a fake Telegram.
// Run: CLAUDE_TOKEN_FILE=~/.config/nas-assistant/token node tests/manual/real-claude.manual.ts
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtempSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../../src/app.ts";
import { parseConfig } from "../../src/config/load.ts";
import { notesManifest } from "../connectors/fixtures/notes-connector.ts";
import { FakeTelegram } from "../telegram/fake-telegram.ts";

const tokenFile = process.env["CLAUDE_TOKEN_FILE"];
if (!tokenFile) throw new Error("set CLAUDE_TOKEN_FILE");
const OWNER = 4242;
const dir = mkdtempSync(join(tmpdir(), "real-"));
const calls: string[] = [];
const notes = createServer((req, res) => {
  calls.push(`${req.method} ${req.url}`);
  res.setHeader("content-type", "application/json");
  if (req.url === "/api/colors") res.end(JSON.stringify([{ id: 1, name: "yellow" }, { id: 2, name: "blue" }]));
  else if (req.method === "POST") { res.statusCode = 201; res.end("{}"); }
  else res.end("[]");
});
await new Promise<void>((r) => notes.listen(0, "127.0.0.1", r));
const telegram = new FakeTelegram();
await telegram.listen();
writeFileSync(join(dir, "notes.json"), JSON.stringify(notesManifest));
const example = JSON.parse(readFileSync(join(import.meta.dirname, "..", "..", "config", "config.example.json"), "utf8"));
const config = parseConfig(
  JSON.stringify({ ...example, ownerTelegramId: OWNER, paths: { ...example.paths, dataDir: join(dir, "data") }, connectors: [{ manifestPath: join(dir, "notes.json"), baseUrl: `http://127.0.0.1:${(notes.address() as AddressInfo).port}`, network: "lan", allowedAddresses: ["127.0.0.1"] }] }),
  "manual",
);
const app = await createApp({ config, telegramToken: "123:test", telegramApiRoot: telegram.apiRoot, claudeEnv: { CLAUDE_CODE_OAUTH_TOKEN: readFileSync(tokenFile, "utf8").trim() }, secrets: { notes: { apiKey: "sk-notes-secret-0001" } }, log: console.log });
await app.start();

const ask = async (text: string, waitFor = 1) => {
  const before = telegram.sent.length;
  telegram.push(FakeTelegram.message(OWNER, OWNER, text));
  for (let t = 0; t < 120_000 && telegram.sent.length < before + waitFor; t += 100) await new Promise((r) => setTimeout(r, 100));
  console.log(`\n> ${text}`);
  for (const m of telegram.sent.slice(before)) console.log(`< ${m.text}`);
};

await ask("Which colours can a note have?");
await ask("I live in Kreis 4 in Zurich, remember that for later.");
console.log("\nfacts file:", existsSync(join(dir, "data", "facts.md")) ? readFileSync(join(dir, "data", "facts.md"), "utf8").split("\n").slice(2).join("\n") : "(none)");
await ask("Create a note called Milk in blue.");
console.log("\nwrites seen by the notes service before confirming:", calls.filter((c) => c.startsWith("POST")));
await ask("yes");
console.log("writes after yes:", calls.filter((c) => c.startsWith("POST")));
await ask("/usage");
await app.stop();
await telegram.close();
notes.close();
process.exit(0);
