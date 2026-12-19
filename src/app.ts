import { join } from "node:path";
import { originOf } from "./core/channel.ts";
import { homeSystemPrompt, reflectSystemPrompt, webSystemPrompt } from "./agent/prompt.ts";
import type { AgentRunner } from "./core/agent-runner.ts";
import { createClaudeAgentRunner } from "./agent/runner.ts";
import { createSession, connectorProposeTool, connectorReadTool } from "./agent/tools.ts";
import type { History, Knowledge, Overview } from "./dashboard/overview.ts";
import { buildChanges, lastAuditLines } from "./audit/history.ts";
import { auditedExecutor } from "./audit/audited-executor.ts";
import { createAuditLog } from "./audit/log.ts";
import { TelegramChannel } from "./channels/telegram/channel.ts";
import type { Config } from "./config/schema.ts";
import { createConfirmation } from "./confirm/confirmation.ts";
import type { Where } from "./confirm/proposer.ts";
import { createCore } from "./core/core.ts";
import { createExecutor } from "./executor/index.ts";
import { loadInstalls } from "./connectors/installs.ts";
import { createDayLog } from "./reflect/day-log.ts";
import { createNightlyJob } from "./reflect/nightly.ts";
import { createReflection } from "./reflect/reflection.ts";
import { createWatchTools } from "./agent/watch-tools.ts";
import { createWebTools } from "./agent/web-tools.ts";
import { createWebTaskQueue } from "./web/queue.ts";
import { createWebHealth } from "./web/health.ts";
import { selfTestBrowser } from "./web/selftest.ts";
import { createWatchRunner } from "./watch/runner.ts";
import { createWatchStore } from "./watch/store.ts";
import { createUsageLog, describeUsage } from "./usage/usage.ts";
import { createChangeLog } from "./digest/changes.ts";
import { buildDigest } from "./digest/digest.ts";
import { createDigestSender } from "./digest/sender.ts";
import { createFactStore } from "./memory/facts.ts";
import { createUndoLast } from "./memory/undo.ts";
import { createSkillStore } from "./skills/store.ts";
import { createSkillTools } from "./agent/skill-tools.ts";
import { createMemoryTools } from "./agent/memory-tools.ts";
import { newActionId } from "./executor/action-id.ts";
import { createConnectorEngine, createConnectorWriter } from "./connectors/engine.ts";
import { createHttpClient, systemResolver } from "./connectors/net.ts";
import { createFileSecretStore } from "./secrets/store.ts";

export interface AppOptions {
  config: Config;
  /** Without it the assistant runs with no chat channel (the Dashboard still works). */
  telegramToken?: string | undefined;
  /** Only for tests: a fake Telegram address. */
  telegramApiRoot?: string;
  /** Environment for the agent process: the Claude credential, or a test API address. */
  claudeEnv: Record<string, string> | (() => Record<string, string>);
  /** Secrets to store at start: connector id, then secret name. The dashboard replaces this later. */
  secrets?: Record<string, Record<string, string>>;
  log?: (line: string) => void;
}

export interface App {
  /** What the Dashboard shows: a fresh snapshot each time. */
  overview(): Overview;
  knowledge(): Knowledge;
  history(): History;
  start(): Promise<void>;
  stop(): Promise<void>;
}

/** Puts the parts together: Telegram, the core, the agent, the connector engine, secrets and the audit log. */
/** The night job may change at most this many skills a night (a safety cap). */
const MAX_NIGHT_CHANGES = 5;
/** All watches together may read this often in a day (the daily budget; reads cost no model tokens). */
const MAX_WATCH_READS_PER_DAY = 400;
/** A public page that must load in the browser self-test. */
const WEB_CANARY = "https://example.com/";
/** Addresses the browser must never reach: the host, cloud metadata, loopback, private and Tailscale ranges, local files. */
const WEB_MUST_FAIL = ["http://host.docker.internal/", "http://169.254.169.254/", "http://127.0.0.1/", "http://[::1]/", "http://10.0.0.1/", "http://192.168.0.1/", "http://172.17.0.1/", "http://100.100.100.100/", "file:///etc/passwd"];
const JOB_TICK_MS = 15 * 60_000; // how often the digest and the night job check whether it is their time

export async function createApp(options: AppOptions): Promise<App> {
  const { config } = options;
  const log = options.log ?? console.log;
  const dataDir = config.paths.dataDir;

  const secrets = createFileSecretStore(join(dataDir, "secrets"));
  for (const [connector, values] of Object.entries(options.secrets ?? {})) {
    for (const [name, value] of Object.entries(values)) secrets.set(connector, name, value);
  }
  const audit = createAuditLog(join(dataDir, "audit.jsonl"), { secrets: () => secrets.allValues() });

  const installs = loadInstalls(config.connectors);
  const changes = createChangeLog(join(dataDir, "changes.jsonl"));
  const facts = createFactStore(join(dataDir, "facts.md"), { onChange: changes.record, maxFacts: config.limits.maxFacts });
  const skills = createSkillStore({
    learnedDir: join(dataDir, "skills", "learned"),
    authoredDir: join(dataDir, "skills", "authored"),
    reservedNames: () => installs.map((install) => install.manifest.id),
    onChange: changes.record,
    maxLearned: config.limits.maxLearnedSkills,
  });
  const watches = createWatchStore(join(dataDir, "watches.json"));
  const usage = createUsageLog(join(dataDir, "usage.json"));
  const dayLog = createDayLog(join(dataDir, "daylog.jsonl"));
  const webTasks = createWebTaskQueue({ dailyCap: config.limits.dailyWebTasks });
  // Web tasks are on only while the browser self-test passes (design: browser and sandbox); without a configured browser they stay off.
  const webHealth = createWebHealth({
    check: () => (config.web ? selfTestBrowser({ browserUrl: config.web.browserUrl, canary: WEB_CANARY, mustFail: [...WEB_MUST_FAIL, ...(config.web.lanTargets ?? []).map((a) => `http://${a}/`)] }) : Promise.resolve({ ok: false, problems: ["No browser is set up."] })),
    onChange: () => {
      prompt = buildPrompt(); // the home agent hears about web tasks only while they work
    },
  });
  const undoLast = createUndoLast([facts, skills]);
  const connectorDeps = { installs, secrets, http: createHttpClient(), resolve: systemResolver };
  const engine = createConnectorEngine(connectorDeps);
  // The writer is held only by the executor, which only a confirmation can reach (ADR 0003).
  const confirmation = createConfirmation({
    now: Date.now,
    newId: newActionId,
    executor: auditedExecutor(createExecutor({ connectors: createConnectorWriter(connectorDeps), facts, undoLast, watches, webTasks }), audit),
  });
  let context: Where = { origin: "telegram" };

  const session = createSession();
  const proposer = {
    propose(input: Parameters<typeof confirmation.propose>[0]) {
      const result = confirmation.propose(input);
      if (result.ok) audit.record({ kind: "action", op: result.action.kind, outcome: "proposed", detail: { id: result.action.id, tier: result.action.tier, origin: result.action.origin, summary: result.action.summary } });
      return result;
    },
  };
  // The prompt, with the facts, is fixed for a whole conversation and rebuilt on /new, so the cached start of every request stays the same (ADR 0009).
  const buildPrompt = () => homeSystemPrompt({ operationIndex: engine.index(), writeIndex: engine.writeIndex(), facts: facts.renderForPrompt(), skills: skills.renderIndex(), web: webHealth.status().enabled });
  let prompt = buildPrompt();
  const homeRunner = createClaudeAgentRunner({
    model: config.models.home,
    maxTurns: config.limits.maxTurnsHome,
    maxBudgetUsd: config.limits.maxBudgetUsdPerRequest,
    systemPrompt: () => prompt,
    tools: [
      connectorReadTool({ engine, session, audit, dayLog }),
      connectorProposeTool({ engine, session, audit, proposer, origin: () => context }),
      ...createMemoryTools({ store: facts, session, audit, proposer, origin: () => context, undoLast }),
      ...createWatchTools({ store: watches, engine, session, audit, proposer, origin: () => context }),
      ...createSkillTools({ store: skills, session, audit, origin: () => context }),
      ...createWebTools({ queue: webTasks, facts, session, audit, proposer, origin: () => context, enabled: () => webHealth.status().enabled, waiting: () => confirmation.current() !== undefined }),
    ],
    audit,
    workDir: join(dataDir, "agent"),
    onUsage: usage.record,
    env: options.claudeEnv,
  });

  // The web agent: fresh conversation each time, only the browser and web search, no tools of ours (design: agent profiles).
  const webRunner = config.web
    ? createClaudeAgentRunner({
        model: config.models.web,
        maxTurns: config.limits.maxTurnsWeb,
        maxBudgetUsd: config.limits.maxBudgetUsdWeb,
        systemPrompt: webSystemPrompt(),
        tools: [],
        browser: { url: config.web.browserUrl, builtinTools: ["WebSearch"] },
        keepSession: false,
        audit,
        workDir: join(dataDir, "agent-web"),
        onUsage: usage.record,
        env: options.claudeEnv,
      })
    : undefined;
  const runner: AgentRunner = {
    run(req) {
      if (req.profile !== "web") return homeRunner.run(req);
      if (!webRunner) throw new Error("web tasks are not set up");
      return webRunner.run(req);
    },
  };

  const channel = options.telegramToken
    ? new TelegramChannel({ token: options.telegramToken, ownerId: config.ownerTelegramId, ...(options.telegramApiRoot ? { apiRoot: options.telegramApiRoot } : {}), log })
    : undefined;
  // With no chat channel, replies have nowhere to go: they are dropped.
  const telegram = { send: (msg: Parameters<TelegramChannel["send"]>[0]) => channel?.send(msg) ?? Promise.resolve() };
  const core = createCore({
    runner,
    send: (msg) => telegram.send(msg),
    confirmation,
    // The origin and the words belong to the request that is running, not to whatever message arrived last.
    onRequestStart: (msg) => {
      nightly.abort(); // an owner request always wins over the night job
      // Only the owner's typed words count as evidence at night; anything spoken could be a guest or the TV.
      dayLog.record(msg.channel === "telegram" ? { kind: "owner", text: msg.text } : { kind: "read_untrusted", text: "a spoken request (words left out)" });
      context = { origin: originOf(msg.channel), ...(msg.room ? { room: msg.room } : {}) };
      session.ownerMessage = msg.text;
    },
    onNewConversation: () => {
      session.tainted = false;
      delete session.ownerMessage;
      session.evidence.clear();
      session.skillChanges = 0;
      session.notices.length = 0;
      prompt = buildPrompt();
    },
    takeNotices: () => session.notices.splice(0),
    takeWebTask: (lane) => webTasks.take(lane),
    dailyRequestCap: config.limits.dailyRequestCap,
    commands: {
      "/memory": () => facts.render() || "I do not remember anything about you yet.",
      "/usage": () => describeUsage(usage.days(7), new Date().toLocaleDateString("sv"), config.limits.dailyRequestCap),
      "/connectors": () =>
        installs.map((i) => `- ${i.manifest.id}: ${i.manifest.title} (${i.manifest.reads.length} reads, ${i.manifest.writes.length} changes that need your OK)`).join("\n") || "No connectors are installed.",
      "/watches": () => watches.list().map((w) => `${w.id}: ${w.name} (${w.state}, every ${w.everyMinutes} min)`).join("\n") || "There are no watches.",
      "/web": () => (config.web ? (webHealth.status().enabled ? "Web tasks are on." : `Web tasks are off.\n${webHealth.status().problems.join("\n")}`) : "Web tasks are not set up."),
      "/digest": () => digest() || "Nothing changed this week.",
      "/skills": () => skills.list().map((s) => `- ${s.name} (${s.origin}): ${s.description}`).join("\n") || "I have not learned any skills yet.",
      "/undo": () => ((result) => (result.ok ? `Undone: ${result.summary}.` : "There is nothing to undo."))(undoLast.undo()),
    },
  });

  const reflection = createReflection({ skills, day: dayLog, audit, now: Date.now, maxChanges: MAX_NIGHT_CHANGES, notify: (text) => telegram.send({ kind: "digest", text }) });
  const reflectRunner = createClaudeAgentRunner({
    model: config.models.reflect,
    maxTurns: config.limits.maxTurnsReflect,
    maxBudgetUsd: config.limits.maxBudgetUsdReflect,
    systemPrompt: reflectSystemPrompt(),
    tools: reflection.tools,
    audit,
    workDir: join(dataDir, "agent-reflect"),
    onUsage: usage.record,
    env: options.claudeEnv,
  });
  const nightly = createNightlyJob({
    statePath: join(dataDir, "nightly.json"),
    now: Date.now,
    time: config.schedule.reflectionTime,
    isIdle: () => core.isIdle(),
    run: async (signal) => void (await reflection.run(reflectRunner, signal)),
  });

  const DIGEST_LOOKBACK_MS = 7 * 86_400_000;
  const digest = () =>
    buildDigest({
      changes: changes.since(Date.now() - DIGEST_LOOKBACK_MS),
      today: new Date().toISOString().slice(0, 10),
      facts: facts.list(),
      skills: { used: skills.list().filter((s) => s.origin === "learned").length, limit: config.limits.maxLearnedSkills },
      notes: { used: facts.list().length, limit: config.limits.maxFacts },
    });
  const watchRunner = createWatchRunner({
    store: watches,
    now: Date.now,
    read: (call) => engine.read(call),
    notify: (text) => telegram.send({ kind: "status", text }),
    maxReadsPerDay: MAX_WATCH_READS_PER_DAY,
  });
  const digestSender = createDigestSender({
    day: config.schedule.digestDay,
    time: config.schedule.digestTime,
    statePath: join(dataDir, "digest.json"),
    now: Date.now,
    build: digest,
    send: (text) => telegram.send({ kind: "digest", text }),
  });
  let digestTimer: NodeJS.Timeout | undefined;

  return {
    async start() {
      audit.record({ kind: "start", outcome: "ok" });
      await channel?.start((msg) => {
        core.handle(msg).catch(() => log("core: could not handle a message"));
      });
      const tick = () => {
        digestSender.tick().catch(() => log("digest: could not send"));
        nightly.tick().catch(() => log("reflection: could not run"));
        watchRunner.tick().catch(() => log("watches: could not run"));
        if (config.web) webHealth.tick().catch(() => log("web: could not run the browser test"));
      };
      void tick();
      digestTimer = setInterval(tick, JOB_TICK_MS);
      digestTimer.unref();
    },
    stop() {
      if (digestTimer) clearInterval(digestTimer);
      return channel?.stop() ?? Promise.resolve();
    },
    history: () => {
      const today = new Date().toLocaleDateString("sv");
      const days = usage.days(7);
      return {
        requests: { today: days.find((d) => d.day === today)?.requests ?? 0, limit: config.limits.dailyRequestCap, lastSevenDays: days.reduce((sum, d) => sum + d.requests, 0) },
        changes: buildChanges({ auditLines: lastAuditLines(join(dataDir, "audit.jsonl"), 5000), memoryChanges: changes.since(Date.now() - 90 * 86_400_000), limit: 50 }),
      };
    },
    knowledge: () => ({
      facts: [...facts.list()].sort((a, b) => b.savedOn.localeCompare(a.savedOn)).map((f) => ({ key: f.key, text: f.text, savedOn: f.savedOn })),
      skills: skills.list().map((s) => ({ name: s.name, description: s.description, origin: s.origin })),
      watches: watches.list().map((w) => ({ name: w.name, state: w.state, everyMinutes: w.everyMinutes })),
    }),
    overview: () => ({
      connectors: installs.map((i) => ({ id: i.manifest.id, title: i.manifest.title, reads: i.manifest.reads.length, changes: i.manifest.writes.length })),
      web: { configured: config.web !== undefined, enabled: webHealth.status().enabled, problems: webHealth.status().problems },
      requestsToday: { used: usage.days(1).find((d) => d.day === new Date().toLocaleDateString("sv"))?.requests ?? 0, limit: config.limits.dailyRequestCap },
      knows: { facts: facts.list().length, skills: skills.list().length, watches: watches.list().length },
    }),
  };
}
