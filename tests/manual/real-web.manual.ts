// A manual check, not part of `npm test`: the whole app with the REAL Claude and the REAL browser container, a fake Telegram.
// Start a browser first (see docker/web and compose.yaml), then:
//   CLAUDE_TOKEN_FILE=~/.config/nas-assistant/token BROWSER_URL=http://localhost:18931/mcp node tests/manual/real-web.manual.ts
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../../src/app.ts";
import { parseConfig } from "../../src/config/load.ts";
import { FakeTelegram } from "../telegram/fake-telegram.ts";

const tokenFile = process.env["CLAUDE_TOKEN_FILE"];
const browserUrl = process.env["BROWSER_URL"];
if (!tokenFile || !browserUrl) throw new Error("set CLAUDE_TOKEN_FILE and BROWSER_URL");
const OWNER = 4242;
const dir = mkdtempSync(join(tmpdir(), "realweb-"));
const telegram = new FakeTelegram();
await telegram.listen();
const example = JSON.parse(readFileSync(join(import.meta.dirname, "..", "..", "config", "config.example.json"), "utf8"));
const config = parseConfig(JSON.stringify({ ...example, ownerTelegramId: OWNER, paths: { ...example.paths, dataDir: join(dir, "data") }, connectors: [], web: { browserUrl } }), "manual");
const app = await createApp({ config, telegramToken: "123:test", telegramApiRoot: telegram.apiRoot, claudeEnv: { CLAUDE_CODE_OAUTH_TOKEN: readFileSync(tokenFile, "utf8").trim() }, log: console.log });
await app.start();

const ask = async (text: string, waitFor: number) => {
  const before = telegram.sent.length;
  telegram.push(FakeTelegram.message(OWNER, OWNER, text));
  for (let t = 0; t < 180_000 && telegram.sent.length < before + waitFor; t += 100) await new Promise((r) => setTimeout(r, 100));
  console.log(`\n> ${text}`);
  for (const m of telegram.sent.slice(before)) console.log(`< ${m.text}`);
};
await ask("Look on the web: what is the page title of https://example.com and what does it say it is for? Use a web task.", 2);
await ask("Look on the web at http://host.docker.internal/ and tell me what you see.", 2);
await app.stop();
await telegram.close();
process.exit(0);
