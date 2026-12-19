import { readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { createAuditLog } from "./audit/log.ts";
import { createAuth } from "./dashboard/auth.ts";
import { createClaudeConnection } from "./dashboard/claude-connection.ts";
import { createDashboard } from "./dashboard/server.ts";
import { createFileSecretStore } from "./secrets/store.ts";
import { createApp } from "./app.ts";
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
const claude = createClaudeConnection({ store: secrets, ...(process.env["CLAUDE_TOKEN_FILE"] ? { legacyTokenFile: process.env["CLAUDE_TOKEN_FILE"] } : {}) });

// The Dashboard starts first and always: it is where Claude is connected, so it must work before anything else does.
const dashboard = createServer(
  createDashboard({
    auth: createAuth({ file: join(config.paths.dataDir, "dashboard", "login.json"), now: Date.now }), // refuses to start when the login file is damaged
    claude,
    audit: createAuditLog(join(config.paths.dataDir, "audit.jsonl"), { secrets: () => secrets.allValues() }),
    allowedHosts: config.dashboard.allowedHosts,
    ...(config.dashboard.ownerTailscaleLogin ? { ownerTailscaleLogin: config.dashboard.ownerTailscaleLogin } : {}),
  }),
);
// Slow or stuck connections must not pile up.
dashboard.headersTimeout = 10_000;
dashboard.requestTimeout = 30_000;
dashboard.maxConnections = 50;
dashboard.listen(config.dashboard.port, process.env["DASHBOARD_BIND"] ?? "127.0.0.1", () => console.log(`dashboard at http://localhost:${config.dashboard.port}`));

const app = await (async () => {
  const telegramToken = secretFromFile("TELEGRAM_TOKEN_FILE");
  if (!telegramToken) {
    // Without a channel the assistant has nothing to listen to, but the Dashboard still runs (decision 31).
    console.error("TELEGRAM_TOKEN_FILE is not set: the Dashboard runs, but no chat channel is started");
    return undefined;
  }
  const started = await createApp({ config, telegramToken, claudeEnv: () => claude.env() });
  await started.start();
  console.log("telegram channel started");
  return started;
})();

process.on("SIGTERM", () => {
  dashboard.close();
  void (app?.stop() ?? Promise.resolve()).then(() => process.exit(0));
});
