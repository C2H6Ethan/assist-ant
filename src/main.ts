import { readFileSync, writeFileSync } from "node:fs";
import { createApp } from "./app.ts";
import { loadConfig } from "./config/load.ts";

const config = loadConfig();
const heartbeatPath = process.env["HEARTBEAT_PATH"] ?? "/tmp/heartbeat";

function beat(): void {
  writeFileSync(heartbeatPath, String(Date.now()));
}
beat();
setInterval(beat, 30_000);
console.log(`nas-assistant running (time zone ${config.timeZone})`);

/** Read a secret from a file whose path is in an environment variable. Never printed. */
function secretFromFile(variable: string): string | undefined {
  const path = process.env[variable];
  return path ? readFileSync(path, "utf8").trim() : undefined;
}

const telegramToken = secretFromFile("TELEGRAM_TOKEN_FILE");
const claudeToken = secretFromFile("CLAUDE_TOKEN_FILE");
if (telegramToken && claudeToken) {
  const app = await createApp({
    config,
    telegramToken,
    claudeEnv: { CLAUDE_CODE_OAUTH_TOKEN: claudeToken },
  });
  await app.start();
  console.log("telegram channel started");
  process.on("SIGTERM", () => void app.stop().then(() => process.exit(0)));
} else {
  // Without a channel the assistant would sit there looking healthy and do nothing.
  console.error("TELEGRAM_TOKEN_FILE and CLAUDE_TOKEN_FILE must both be set");
  process.exit(1);
}
