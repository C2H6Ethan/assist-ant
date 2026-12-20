import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { originOf } from "./core/channel.ts";
import { homeSystemPrompt, reflectSystemPrompt, webSystemPrompt } from "./agent/prompt.ts";
import type { AgentRunner } from "./core/agent-runner.ts";
import { createClaudeAgentRunner } from "./agent/runner.ts";
import { createSession, connectorProposeTool, connectorReadTool } from "./agent/tools.ts";
import { createViews, type Views } from "./dashboard/snapshots.ts";
import { dayIn } from "./text/day.ts";
import { actionDetail, auditedExecutor } from "./audit/audited-executor.ts";
import { createAuditLog } from "./audit/log.ts";
import { TelegramChannel } from "./channels/telegram/channel.ts";
import type { Config } from "./config/schema.ts";
import { createStrictMode, type StrictMode } from "./settings/strict-mode.ts";
import { createAutoBackup, createAutoBackupSwitch, type AutoBackupSwitch } from "./backup/auto-backup.ts";
import { createBackupStore, type BackupStore } from "./backup/store.ts";
import { createConfirmation, type Confirmation } from "./confirm/confirmation.ts";
import type { Where } from "./confirm/proposer.ts";
import { createCore } from "./core/core.ts";
import { createTalk, type Talk } from "./dashboard/talk.ts";
import type { DashboardDeps } from "./dashboard/server.ts";
import { createExecutor } from "./executor/index.ts";
import { forgetUnusedKey } from "./executor/connectors-executor.ts";
import { createInstallStore, type InstallStore } from "./connectors/install-store.ts";
import { createDrafts, type Drafts } from "./connectors/drafts.ts";
import type { Install } from "./connectors/request.ts";
import { tryReads } from "./connectors/check.ts";
import { createManifestWriter, WRITER_PROMPT } from "./agent/manifest-writer.ts";
import { createDraftTool, createShowConnectorTool } from "./agent/draft-tools.ts";
import { TURN_ON_KIND } from "./confirm/dashboard-changes.ts";
import { createConnectorSetup, type ConnectorSetup } from "./connectors/setup.ts";
import { loadInstalls } from "./connectors/installs.ts";
import { createDayLog } from "./reflect/day-log.ts";
import { keepTips, NOTE_CHECKER_PROMPT, NOTE_WRITER_PROMPT, writeConnectorNotes } from "./reflect/connector-notes.ts";
import { createConnectorNotes, type ConnectorNotes } from "./connectors/notes.ts";
import { createNightlyJob } from "./reflect/nightly.ts";
import { createReflection } from "./reflect/reflection.ts";
import { createWatchTools } from "./agent/watch-tools.ts";
import { createSetupButtonTool } from "./agent/setup-button-tool.ts";
import { createWayTools, wayNames } from "./agent/way-tools.ts";
import { createAlerter } from "./notify/alerter.ts";
import { createWays } from "./notify/ways.ts";
import { createWebTools, holdsPersonalData } from "./agent/web-tools.ts";
import { createWebTaskQueue } from "./web/queue.ts";
import { createWebSearch, type WebSearch } from "./web/search.ts";
import { selfTestBrowser } from "./web/selftest.ts";
import { createWatchRunner } from "./watch/runner.ts";
import { createWebValue } from "./watch/web-value.ts";
import { createWatchStore, STATE_WORDS } from "./watch/store.ts";
import { createUsageLog, describeUsage } from "./usage/usage.ts";
import { isNumber, readField } from "./storage/json-file.ts";
import { writeAtomic } from "./storage/atomic-file.ts";
import { createChangeLog } from "./audit/changes.ts";
import { withClock } from "./agent/clock.ts";
import { createFactStore } from "./memory/facts.ts";
import { createUndoLast } from "./memory/undo.ts";
import { createSkillStore } from "./skills/store.ts";
import { createSkillTools } from "./agent/skill-tools.ts";
import { createMemoryTools, FACT_CHECKER_PROMPT } from "./agent/memory-tools.ts";
import { newActionId } from "./executor/action-id.ts";
import { createConnectorEngine, createConnectorWriter } from "./connectors/engine.ts";
import { createHttpClient, systemResolver } from "./connectors/net.ts";
import { createFileSecretStore, type SecretStore } from "./secrets/store.ts";

/** The folder of reviewed connector manifests that ships with the app. */
const CATALOGUE_DIR = fileURLToPath(new URL("../catalogue", import.meta.url));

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
  views: Views;
  /** Removes one fact or learned skill, as clicked on "What it knows". */
  forget: DashboardDeps["forget"];
  /** The typed conversation of the Dashboard. */
  talk: Talk;
  /** Approve or refuse the waiting change from the Dashboard. */
  actions: Pick<Confirmation, "approveOnDashboard" | "denyOnDashboard" | "propose">;
  backups: BackupStore;
  strict: StrictMode;
  /** What the Dashboard needs to add, check, change and remove apps. */
  connectors: { store: InstallStore; drafts: Pick<Drafts, "remove">; notes: Pick<ConnectorNotes, "read" | "clear">; setup: ConnectorSetup; secrets: Pick<SecretStore, "hint"> };
  webSearch: WebSearch;
  autoBackup: AutoBackupSwitch;
  start(): Promise<void>;
  stop(): Promise<void>;
}

/** Puts the parts together: Telegram, the core, the agent, the connector engine, secrets and the audit log. */
/** The night job may change at most this many skills a night (a safety cap). */
const MAX_NIGHT_CHANGES = 5;
/** Most messages sent to the owner in a day, so nothing can flood them. */
const MAX_MESSAGES_PER_DAY = 50;
/** All watches together may read this often in a day (the daily budget; reads cost no model tokens). */
const MAX_WATCH_READS_PER_DAY = 400;
/** A public page that must load in the browser self-test. */
const WEB_CANARY = "https://example.com/";
/** Addresses the browser must never reach: the host, cloud metadata, loopback, private and Tailscale ranges, local files. */
const WEB_MUST_FAIL = ["http://host.docker.internal/", "http://169.254.169.254/", "http://127.0.0.1/", "http://[::1]/", "http://10.0.0.1/", "http://192.168.0.1/", "http://172.17.0.1/", "http://100.100.100.100/", "file:///etc/passwd"];
const FIRST_CHECK_MS = 5_000;
const JOB_TICK_MS = 15 * 60_000; // how often the night job and the backup check whether it is their time
const WATCH_TICK_MS = 60_000; // a watch that tells once is due every minute; the others only when their own time has come

export async function createApp(options: AppOptions): Promise<App> {
  const { config } = options;
  const log = options.log ?? console.log;
  const dataDir = config.paths.dataDir;

  const secrets = createFileSecretStore(join(dataDir, "secrets"));
  // Compose puts an installed helper's password here; without the helper the file is empty.
  const helperKey = (name: string): string | undefined => {
    try {
      return readFileSync(join("/run/secrets", name), "utf8").trim() || undefined;
    } catch {
      return undefined;
    }
  };
  for (const [connector, values] of Object.entries(options.secrets ?? {})) {
    for (const [name, value] of Object.entries(values)) secrets.set(connector, name, value);
  }
  const audit = createAuditLog(join(dataDir, "audit.jsonl"), { secrets: () => secrets.allValues() });

  const shipped = createInstallStore({ file: join(dataDir, "connectors.json"), catalogueDir: CATALOGUE_DIR, configured: loadInstalls(config.connectors) });
  const drafts = createDrafts({
    dir: join(dataDir, "drafts"),
    taken: shipped.catalogue().map((c) => c.id),
    // Asked only when a draft is written, long after both of these exist.
    inUse: (id) => {
      if (installStore.discardLeftover(id)) secrets.removeConnector(id); // its draft was lost: the old key must not meet a new one
      return installStore.records().some((r) => r.id === id) || (confirmation.current()?.kind === TURN_ON_KIND && confirmation.current()?.params["id"] === id);
    },
  });
  const installStore = createInstallStore({ file: join(dataDir, "connectors.json"), catalogueDir: CATALOGUE_DIR, configured: loadInstalls(config.connectors), drafts });
  const installs = installStore.installs;
  const removedStamp = join(dataDir, "removed.json");
  const changes = createChangeLog(join(dataDir, "changes.jsonl"));
  const facts = createFactStore(join(dataDir, "facts.md"), { onChange: changes.record, maxFacts: config.limits.maxFacts });
  const skills = createSkillStore({
    learnedDir: join(dataDir, "skills", "learned"),
    authoredDir: join(dataDir, "skills", "authored"),
    reservedNames: () => installs().map((install) => install.manifest.id),
    onChange: changes.record,
    maxLearned: config.limits.maxLearnedSkills,
  });
  const watches = createWatchStore(join(dataDir, "watches.json"));
  const usage = createUsageLog(join(dataDir, "usage.json"), { timeZone: config.timeZone });
  const dayLog = createDayLog(join(dataDir, "daylog.jsonl"));
  const webTasks = createWebTaskQueue({ dailyCap: config.limits.dailyWebTasks });
  // Web tasks are on only while the browser self-test passes (design: browser and sandbox); without a configured browser they stay off.
  const webHealth = createWebSearch({
    path: join(dataDir, "web-search.json"),
    configured: config.web !== undefined,
    check: () => (config.web ? selfTestBrowser({ browserUrl: config.web.browserUrl, canary: WEB_CANARY, mustFail: [...WEB_MUST_FAIL, ...(config.web.lanTargets ?? []).map((a) => `http://${a}/`)] }) : Promise.resolve({ ok: false, problems: ["No browser is set up."] })),
  });
  const autoBackupSwitch = createAutoBackupSwitch(join(dataDir, "auto-backup.json"));
  const strict = createStrictMode(join(dataDir, "settings.json"));
  const backups = createBackupStore({ dataDir, now: Date.now, timeZone: config.timeZone });
  const undoLast = createUndoLast([facts, skills]);
  // A new watch is checked right away: the job timer alone would leave the owner waiting up to a quarter of an hour.
  const checkSoon = <T extends { ok: boolean }>(added: T): T => {
    if (added.ok) setTimeout(() => void watchRunner.tick().catch(() => log("watches: could not run")), FIRST_CHECK_MS).unref();
    return added;
  };
  const connectorDeps = { installs, secrets, http: createHttpClient(), resolve: systemResolver };
  const engine = createConnectorEngine(connectorDeps);
  // The writer is held only by the executor, which only a confirmation can reach (ADR 0003).
  const confirmation = createConfirmation({
    now: Date.now,
    newId: newActionId,
    onSettled: (action, how) => {
      audit.record({ kind: "action", op: action.kind, outcome: how, detail: actionDetail(action) });
      forgetUnusedKey(action, { store: installStore, secrets });
    },
    executor: auditedExecutor(createExecutor({ connectors: createConnectorWriter(connectorDeps), facts, undoLast, watches: { ...watches, add: (watch) => checkSoon(watches.add(watch)) }, webTasks, backups, strict, installs: { store: installStore, drafts } }), audit),
  });
  confirmation.setStrictMode(strict.isOn());
  strict.onChange((on) => confirmation.setStrictMode(on));
  let context: Where = { origin: "telegram" };
  let webCheck: AbortController | undefined;

  const session = createSession();
  const connectorNotes = createConnectorNotes({ file: join(dataDir, "connector-notes.json") });
  const installOf = (id: string) => installStore.installs().find((i) => i.manifest.id === id);
  const failures = async (install: Install) => (await tryReads(connectorDeps, install)).map((f) => `${f.description}: ${f.problem}`);
  const proposer = {
    propose(input: Parameters<typeof confirmation.propose>[0]) {
      const result = confirmation.propose(input);
      if (result.ok) audit.record({ kind: "action", op: result.action.kind, outcome: "proposed", detail: actionDetail(result.action) });
      return result;
    },
  };
  const ways = createWays({
    file: join(dataDir, "ways.json"),
    installs,
    writer: createConnectorWriter(connectorDeps),
    ...(options.telegramToken ? { builtIn: (text: string) => channel!.send({ kind: "status", text }) } : {}),
    now: Date.now,
    timeZone: config.timeZone,
    perDay: MAX_MESSAGES_PER_DAY,
    audit,
  });
  // What it remembers is read once for a conversation (ADR 0009). What it can use is read for every request, so a connector
  // or web search that changed is there at once. Unchanged, the text is the same, so it stays cached.
  const readNotes = () => ({ facts: facts.renderForPrompt(), skills: skills.renderIndex() });
  let notes = readNotes();
  const readyConnectors = () => installStore.catalogue().filter((c) => !c.draft && !installStore.records().some((r) => r.id === c.id && r.enabled));
  const homePrompt = () => homeSystemPrompt({ operationIndex: engine.index(), writeIndex: engine.writeIndex(), ...notes, web: webHealth.status().enabled, ways: wayNames(ways), ready: readyConnectors().map((c) => `${c.name}: ${c.summary}`) });
  // Models with no tools at all, so a planted line has nothing to act with: they write and check connector tips and check facts.
  const asker = (systemPrompt: string) => {
    const runner = createClaudeAgentRunner({
      model: config.models.reflect,
      effort: config.effort.reflect,
      maxTurns: 1,
      maxBudgetUsd: config.limits.maxBudgetUsdPerRequest,
      systemPrompt,
      tools: [],
      keepSession: false,
      audit,
      workDir: join(dataDir, "agent-notes"),
      onUsage: usage.record,
      env: options.claudeEnv,
    });
    return async (prompt: string, signal = new AbortController().signal) => {
      const result = await runner.run({ profile: "reflect", prompt, signal });
      return result.error ? undefined : result.text;
    };
  };
  const writeNote = asker(NOTE_WRITER_PROMPT);
  const checkNote = asker(NOTE_CHECKER_PROMPT);
  const checkFact = asker(FACT_CHECKER_PROMPT);
  const homeRunner = createClaudeAgentRunner({
    model: config.models.home,
    effort: config.effort.home,
    maxTurns: config.limits.maxTurnsHome,
    maxBudgetUsd: config.limits.maxBudgetUsdPerRequest,
    systemPrompt: homePrompt,
    tools: [
      connectorReadTool({ engine, session, audit, dayLog, repairable: (id) => installOf(id)?.showRequest === true, notes: connectorNotes }),
      createShowConnectorTool({ drafts }),
      createDraftTool({
        drafts,
        session,
        audit,
        // A separate helper with nothing but web search: the page text never reaches this conversation.
        write: createManifestWriter(
          createClaudeAgentRunner({
            model: config.models.writer,
            effort: config.effort.writer,
            maxTurns: config.limits.maxTurnsHome,
            maxBudgetUsd: config.limits.maxBudgetUsdPerRequest,
            systemPrompt: WRITER_PROMPT,
            tools: [],
            builtinTools: ["WebSearch"],
            keepSession: false,
            audit,
            workDir: join(dataDir, "agent-writer"),
            onUsage: usage.record,
            env: options.claudeEnv,
          }),
          () => core.signal(),
        ),
        holdsPersonalData: (text) => holdsPersonalData(text, facts),
        learned: (id, tips) => keepTips(id, `${tips}\n${connectorNotes.read(id) ?? ""}`, { notes: connectorNotes, check: checkNote }),
        repair: {
          isOn: (id) => installOf(id) !== undefined,
          tryOut: async (id) => {
            const install = installOf(id);
            return install ? failures(install) : [];
          },
          proposer,
          origin: () => context,
        },
        // As an internet connector with no key: it may only reach public addresses.
        // Example values the model picked are not sent anywhere unseen if they hold something personal.
        tryOut: async (manifest, baseUrl) => (holdsPersonalData(JSON.stringify(manifest.reads.map((r) => r.example ?? {})), facts) ? [] : failures({ manifest, baseUrl, network: "internet" })),
      }),
      createSetupButtonTool({ session, ready: readyConnectors }),
      connectorProposeTool({ engine, session, audit, proposer, origin: () => context }),
      ...createMemoryTools({ store: facts, session, audit, proposer, origin: () => context, undoLast, check: checkFact }),
      ...createWayTools({ ways, session, audit, repairable: (id) => drafts.list().some((d) => d.manifest.id === id) }),
      ...createWatchTools({ ways, isLocal: (id) => installStore.installs().some((i) => i.manifest.id === id && i.network === "lan"), store: watches, engine, session, audit, proposer, origin: () => context, ...(config.web ? { web: { enabled: () => webHealth.status().enabled, holdsPersonalData: (text: string) => holdsPersonalData(text, facts) } } : {}) }),
      ...createSkillTools({ store: skills, session, audit, origin: () => context }),
      // Without the browser there is no web task, so the assistant is not offered one.
      ...(config.web ? createWebTools({ queue: webTasks, ways, facts, session, audit, proposer, origin: () => context, enabled: () => webHealth.status().enabled, waiting: () => confirmation.current() !== undefined }) : []),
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
        effort: config.effort.web,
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
      // Asked again here: a task may have been queued or approved before web search was switched off or failed its test.
      if (!webHealth.status().enabled) return Promise.resolve({ text: "", sessionId: "", error: "web search is off" });
      return webRunner.run(req);
    },
  };

  if (options.telegramToken && config.ownerTelegramId === undefined) throw new Error("A Telegram token is set, so the config needs ownerTelegramId (your numeric Telegram ID).");
  const channel = options.telegramToken
    ? new TelegramChannel({ token: options.telegramToken, ownerId: config.ownerTelegramId!, ...(options.telegramApiRoot ? { apiRoot: options.telegramApiRoot } : {}), log })
    : undefined;
  // Everything the owner is told also shows on the Dashboard's Talk page, so nothing is lost without Telegram.
  const talk = createTalk({ handle: (msg) => core.handle(msg), isIdle: () => core.isIdle(), now: Date.now });
  const telegram = {
    send: (msg: Parameters<TelegramChannel["send"]>[0]) => {
      talk.receive(msg);
      const sent = channel?.send(msg) ?? Promise.resolve();
      // An answer is already on the Talk page, so Telegram being away must not fail the request. Watch messages still fail, to be tried again.
      return msg.kind === "status" ? sent : sent.catch(() => log("telegram: could not send"));
    },
  };
  const core = createCore({
    runner: withClock(runner, { now: Date.now, timeZone: config.timeZone }),
    send: (msg) => telegram.send(msg),
    confirmation,
    // The origin and the words belong to the request that is running, not to whatever message arrived last.
    onRequestStart: (msg) => {
      nightly.abort(); // an owner request always wins over the night job
      webCheck?.abort(); // and over a web watch, which shares the browser
      // Only the owner's typed words count as evidence at night; anything spoken could be a guest or the TV.
      dayLog.record(originOf(msg.channel) === "telegram" ? { kind: "owner", text: msg.text } : { kind: "read_untrusted", text: "a spoken request (words left out)" });
      context = { origin: originOf(msg.channel), ...(msg.room ? { room: msg.room } : {}) };
      session.ownerMessage = msg.text;
    },
    onNewConversation: () => {
      session.tainted = false;
      delete session.ownerMessage;
      session.evidence.clear();
      session.skillChanges = 0;
      session.notices.length = 0;
      notes = readNotes();
    },
    takeNotices: () => session.notices.splice(0),
    takeSteps: () => session.steps.take(),
    takeWebTask: (lane) => webTasks.take(lane),
    sendToOwner: (text, options) => ways.send(text, options),
    dailyRequestCap: config.limits.dailyRequestCap,
    timeZone: config.timeZone,
    commands: {
      "/memory": () => facts.render() || "I do not remember anything about you yet.",
      "/usage": () => describeUsage(usage.days(7), dayIn(Date.now(), config.timeZone), config.limits.dailyRequestCap),
      "/connectors": () =>
        installs().map((i) => `- ${i.manifest.id}: ${i.manifest.title} (${i.manifest.reads.length} reads, ${i.manifest.writes.length} changes that need your OK)`).join("\n") || "No connectors are installed.",
      "/watches": () => watches.list().map((w) => `${w.id}: ${w.name} (${STATE_WORDS[w.state]}, every ${w.everyMinutes} min)`).join("\n") || "There are no watches.",
      "/web": () => (config.web ? (webHealth.status().enabled ? "Web tasks are on." : `Web tasks are off.\n${webHealth.status().on ? webHealth.status().problems.join("\n") : "Turned off on the Dashboard."}`) : "Web tasks are not set up."),
      "/skills": () => skills.list().map((s) => `- ${s.name} (${s.origin}): ${s.description}`).join("\n") || "I have not learned any skills yet.",
      "/undo": () => ((result) => (result.ok ? `Undone: ${result.summary}.` : "There is nothing to undo."))(undoLast.undo()),
    },
  });

  const reflection = createReflection({ skills, day: dayLog, audit, now: Date.now, maxChanges: MAX_NIGHT_CHANGES, notBefore: () => readField(removedStamp, "at", isNumber) ?? 0 });
  const reflectRunner = createClaudeAgentRunner({
    model: config.models.reflect,
    effort: config.effort.reflect,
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
    run: async (signal) => {
      await reflection.run(reflectRunner, signal);
      await writeConnectorNotes({ notes: connectorNotes, write: writeNote, check: checkNote, signal });
    },
  });

  const watchRunner = createWatchRunner({
    store: watches,
    now: Date.now,
    read: (call) => engine.read({ ...call, whole: true }),
    ...(webRunner ? { web: { ready: () => webHealth.status().enabled && core.isIdle(), value: createWebValue(webRunner, () => (webCheck = new AbortController()).signal) } } : {}),
    notify: createAlerter({ ways, keep: (text) => talk.receive({ kind: "status", text }), isKept: (text) => talk.messages().at(-1)?.text === text }),
    maxReadsPerDay: MAX_WATCH_READS_PER_DAY,
  });
  const autoBackup = createAutoBackup({
    store: backups,
    isOn: autoBackupSwitch.isOn,
    statePath: join(dataDir, "auto-backup-state.json"),
    now: Date.now,
    onSuccess: (name) => audit.record({ kind: "backup", op: "auto_backup", outcome: "ok", detail: { name } }),
    onFailure: (message) => audit.record({ kind: "backup", op: "auto_backup", outcome: "failed", detail: { reason: message } }),
  });
  let jobTimer: NodeJS.Timeout | undefined;
  let watchTimer: NodeJS.Timeout | undefined;

  return {
    async start() {
      audit.record({ kind: "start", outcome: "ok" });
      await channel?.start((msg) => {
        core.handle(msg).catch(() => log("core: could not handle a message"));
      });
      const tick = () => {
        nightly.tick().catch(() => log("reflection: could not run"));
        autoBackup.tick().catch(() => log("backup: could not run the weekly backup"));
        webHealth.tick().catch(() => log("web: could not run the browser test"));
      };
      void tick();
      jobTimer = setInterval(tick, JOB_TICK_MS);
      jobTimer.unref();
      const watch = () => void watchRunner.tick().catch(() => log("watches: could not run"));
      watch();
      watchTimer = setInterval(watch, WATCH_TICK_MS);
      watchTimer.unref();
    },
    stop() {
      if (jobTimer) clearInterval(jobTimer);
      if (watchTimer) clearInterval(watchTimer);
      return channel?.stop() ?? Promise.resolve();
    },
    actions: {
      propose: (input) => confirmation.propose(input),
      denyOnDashboard: (id) => confirmation.denyOnDashboard(id),
      async approveOnDashboard(id) {
        const outcome = await confirmation.approveOnDashboard(id);
        core.runApproved();
        return outcome;
      },
    },
    talk,
    backups,
    strict,
    webSearch: webHealth,
    autoBackup: autoBackupSwitch,
    connectors: { store: installStore, drafts, notes: connectorNotes, setup: createConnectorSetup({ helperKey, store: installStore, secrets, http: connectorDeps.http, resolve: connectorDeps.resolve }), secrets },
    forget: (kind, name) => {
      const removed = (kind === "fact" ? facts.forget(name) : skills.delete(name)).ok;
      if (removed) {
        core.startFreshNext(); // the old conversation could still repeat it
        writeAtomic(removedStamp, JSON.stringify({ at: Date.now() })); // and tonight must not learn it again
      }
      return removed;
    },
    views: createViews({ installs, webHealth, usage, dailyRequestCap: config.limits.dailyRequestCap, facts, skills, watches, changes, limits: config.limits, backups, confirmation, dataDir, now: Date.now }),
  };
}
