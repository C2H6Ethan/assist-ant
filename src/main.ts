import { readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { createAuditLog } from "./audit/log.ts";
import { createAuth } from "./dashboard/auth.ts";
import { createClaudeConnection } from "./dashboard/claude-connection.ts";
import { createRefusal } from "./dashboard/refuse.ts";
import { createDashboard } from "./dashboard/server.ts";
import { createFileSecretStore } from "./secrets/store.ts";
import { createApp } from "./app.ts";
import { createHttpSpeechToText } from "./speech/stt.ts";
import { createHttpTextToSpeech } from "./speech/tts.ts";
import { loadConfig } from "./config/load.ts";

const config = loadConfig();
const heartbeatPath = process.env["HEARTBEAT_PATH"] ?? "/tmp/heartbeat";

function beat(): void {
  writeFileSync(heartbeatPath, String(Date.now()));
}
beat();
setInterval(beat, 30_000);
console.log(`assist-ant running (time zone ${config.timeZone})`);

/** Read a secret from a file whose path is in an environment variable. Never printed. */
function secretFromFile(variable: string): string | undefined {
  const path = process.env[variable];
  return path ? readFileSync(path, "utf8").trim() : undefined;
}

const secrets = createFileSecretStore(join(config.paths.dataDir, "secrets"));
const claude = createClaudeConnection({ store: secrets, stampFile: join(config.paths.dataDir, "claude-key.json"), ...(process.env["CLAUDE_TOKEN_FILE"] ? { legacyTokenFile: process.env["CLAUDE_TOKEN_FILE"] } : {}) });

// The Dashboard needs the running app for what it shows, so the app is built first. (A broken config stops the start before anything listens, and says why.)
// Without a Telegram token the assistant has no chat channel, but everything else (and the Dashboard) still runs (decision 31).
const telegramToken = secretFromFile("TELEGRAM_TOKEN_FILE");
if (!telegramToken) console.error("No Telegram chat channel: TELEGRAM_TOKEN_FILE is empty or not set. (The Telegram connector that only sends messages uses the token saved on the Dashboard and is not affected.)");
const app = await createApp({ config, telegramToken, claudeEnv: () => claude.env() });

const dashboardRequests = createDashboard({
  auth: createAuth({ file: join(config.paths.dataDir, "dashboard", "login.json"), now: Date.now }), // refuses to start when the login file is damaged
  claude,
  views: app.views,
  forget: app.forget,
  backups: app.backups,
  autoBackup: app.autoBackup,
  webSearch: app.webSearch,
  strict: app.strict,
  connectors: app.connectors,
  actions: app.actions,
  talk: app.talk,
  // The speech container of the Docker install (compose profile "voice"). Without it the microphone says so and typing still works.
  ...(process.env["SPEECH_URL"] ? { speech: createHttpSpeechToText({ url: process.env["SPEECH_URL"], timeoutMs: 20_000 }) } : {}),
  // The voice container (same profile): it reads answers aloud. Without it the Talk page uses the browser's own voice.
  ...(process.env["DASHBOARD_HOST_PORT"] ? { hostPort: process.env["DASHBOARD_HOST_PORT"] } : {}),
  ...(process.env["TTS_URL"] ? { tts: createHttpTextToSpeech({ url: process.env["TTS_URL"], timeoutMs: 20_000 }) } : {}),
  now: Date.now,
  timeZone: config.timeZone,
  audit: createAuditLog(join(config.paths.dataDir, "audit.jsonl"), { secrets: () => secrets.allValues() }),
  allowedHosts: config.dashboard.allowedHosts,
  ...(config.dashboard.ownerTailscaleLogin ? { ownerTailscaleLogin: config.dashboard.ownerTailscaleLogin } : {}),
});
// In the Docker install the browser shares a network with the core; it is never answered (see dashboard/refuse.ts).
const refused = process.env["DASHBOARD_REFUSE_FROM"] ? createRefusal(process.env["DASHBOARD_REFUSE_FROM"]) : undefined;
const dashboard = createServer((req, res) => {
  if (!refused) return dashboardRequests(req, res);
  void refused(req.socket.remoteAddress ?? "").then((no) => (no ? req.socket.destroy() : dashboardRequests(req, res)));
});
// Slow or stuck connections must not pile up.
dashboard.headersTimeout = 10_000;
dashboard.requestTimeout = 30_000;
dashboard.maxConnections = 50;
dashboard.listen(config.dashboard.port, process.env["DASHBOARD_BIND"] ?? "127.0.0.1", () => console.log(`dashboard at http://localhost:${config.dashboard.port}`));

await app.start();
if (telegramToken) console.log("telegram channel started");

process.on("SIGTERM", () => {
  dashboard.close();
  void app.stop().then(() => process.exit(0));
});
