// A manual check: creating a web watch the way an owner does, with the REAL Claude and browser, a fake Telegram.
// Start a browser first (as for real-web.manual.ts), then:
//   CLAUDE_TOKEN_FILE=... BROWSER_URL=http://localhost:18931/mcp node tests/manual/real-web-watch.manual.ts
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
const telegram = new FakeTelegram();
await telegram.listen();
const config = parseConfig(JSON.stringify({ ownerTelegramId: OWNER, paths: { dataDir: join(mkdtempSync(join(tmpdir(), "realwatch-")), "data") }, web: { browserUrl } }), "manual");
const app = await createApp({ config, telegramToken: "123:test", telegramApiRoot: telegram.apiRoot, claudeEnv: { CLAUDE_CODE_OAUTH_TOKEN: readFileSync(tokenFile, "utf8").trim() }, log: console.log });
await app.start();

const started = Date.now();
const show = async (text: string | undefined, waitFor: number, limitMs: number) => {
  const before = telegram.sent.length;
  if (text !== undefined) telegram.push(FakeTelegram.message(OWNER, OWNER, text));
  for (let t = 0; t < limitMs && telegram.sent.length < before + waitFor; t += 200) await new Promise((r) => setTimeout(r, 200));
  if (text !== undefined) console.log(`\n> ${text}`);
  for (const m of telegram.sent.slice(before)) console.log(`< [${Math.round((Date.now() - started) / 1000)}s] ${m.text}`);
};
// The browser self-test runs right after start; web tasks are offered only once it has passed.
await new Promise((r) => setTimeout(r, 20_000));
await show("Tell me when the book 'A Light in the Attic' on books.toscrape.com costs less than 60 pounds.", 1, 120_000);
await show("yes", 1, 30_000);
await show(undefined, 1, 300_000);
await show("What are you watching for me?", 1, 60_000);
await app.stop();
await telegram.close();
process.exit(0);
