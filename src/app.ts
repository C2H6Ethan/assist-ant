import { readFileSync } from "node:fs";
import { join } from "node:path";
import { originOf } from "./core/channel.ts";
import { homeSystemPrompt } from "./agent/prompt.ts";
import { createClaudeAgentRunner } from "./agent/runner.ts";
import { createSession, packProposeTool, packReadTool } from "./agent/tools.ts";
import { createAuditLog } from "./audit/log.ts";
import { TelegramChannel } from "./channels/telegram/channel.ts";
import type { Config } from "./config/schema.ts";
import { createConfirmation, type Origin } from "./confirm/confirmation.ts";
import { createCore } from "./core/core.ts";
import { createPackExecutor } from "./executor/pack-executor.ts";
import { newActionId } from "./executor/action-id.ts";
import { createPackEngine, createPackWriter, type Install } from "./packs/engine.ts";
import { parseManifest } from "./packs/manifest.ts";
import { createHttpClient, systemResolver } from "./packs/net.ts";
import { createFileSecretStore } from "./secrets/store.ts";

export interface AppOptions {
  config: Config;
  telegramToken: string;
  /** Only for tests: a fake Telegram address. */
  telegramApiRoot?: string;
  /** Environment for the agent process: the Claude credential, or a test API address. */
  claudeEnv: Record<string, string>;
  /** Secrets to store at start: pack id, then secret name. The panel replaces this later. */
  secrets?: Record<string, Record<string, string>>;
  log?: (line: string) => void;
}

export interface App {
  start(): Promise<void>;
  stop(): Promise<void>;
}

/** Puts the parts together: Telegram, the core, the agent, the pack engine, secrets and the audit log. */
export async function createApp(options: AppOptions): Promise<App> {
  const { config } = options;
  const log = options.log ?? console.log;
  const dataDir = config.paths.dataDir;

  const secrets = createFileSecretStore(join(dataDir, "secrets"));
  for (const [pack, values] of Object.entries(options.secrets ?? {})) {
    for (const [name, value] of Object.entries(values)) secrets.set(pack, name, value);
  }
  const audit = createAuditLog(join(dataDir, "audit.jsonl"), { secrets: () => secrets.allValues() });

  const installs: Install[] = config.packs.map((entry) => {
    const parsed = parseManifest(JSON.parse(readFileSync(entry.manifestPath, "utf8")));
    if (!parsed.ok) throw new Error(`pack ${entry.manifestPath} is invalid: ${parsed.errors.join("; ")}`);
    return {
      manifest: parsed.manifest,
      baseUrl: entry.baseUrl,
      network: entry.network,
      ...(entry.allowedAddresses ? { allowedAddresses: entry.allowedAddresses } : {}),
      ...(entry.timeoutMs ? { timeoutMs: entry.timeoutMs } : {}),
    };
  });
  const ids = new Set<string>();
  for (const install of installs) {
    if (ids.has(install.manifest.id)) throw new Error(`pack "${install.manifest.id}" is installed twice`);
    ids.add(install.manifest.id);
    if (install.network === "internet" && !install.baseUrl.startsWith("https://")) {
      throw new Error(`pack "${install.manifest.id}" is on the internet and must use https`);
    }
  }
  const packDeps = { installs, secrets, http: createHttpClient(), resolve: systemResolver };
  const engine = createPackEngine(packDeps);
  // The writer is held only by the executor, which only a confirmation can reach (ADR 0003).
  const confirmation = createConfirmation({
    now: Date.now,
    newId: newActionId,
    executor: createPackExecutor(createPackWriter(packDeps)),
  });
  let context: { origin: Origin; room?: string } = { origin: "telegram" };

  const session = createSession();
  const runner = createClaudeAgentRunner({
    model: config.models.home,
    maxTurns: config.limits.maxTurnsHome,
    maxBudgetUsd: config.limits.maxBudgetUsdPerRequest,
    systemPrompt: homeSystemPrompt({ operationIndex: engine.index(), writeIndex: engine.writeIndex() }),
    tools: [
      packReadTool({ engine, session, audit }),
      packProposeTool({ engine, session, audit, proposer: { propose: (input) => confirmation.propose(input) }, origin: () => context }),
    ],
    audit,
    workDir: join(dataDir, "agent"),
    env: options.claudeEnv,
  });

  const telegram = new TelegramChannel({
    token: options.telegramToken,
    ownerId: config.ownerTelegramId,
    ...(options.telegramApiRoot ? { apiRoot: options.telegramApiRoot } : {}),
    log,
  });
  const core = createCore({
    runner,
    send: (msg) => telegram.send(msg),
    confirmation,
    onMessage: (msg) => {
      context = { origin: originOf(msg.channel), ...(msg.room ? { room: msg.room } : {}) };
    },
    onNewConversation: () => {
      session.tainted = false;
    },
  });

  return {
    async start() {
      audit.record({ kind: "start", outcome: "ok" });
      await telegram.start((msg) => {
        core.handle(msg).catch(() => log("core: could not handle a message"));
      });
    },
    stop: () => telegram.stop(),
  };
}
