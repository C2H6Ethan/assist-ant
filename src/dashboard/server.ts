import type { WebSearch } from "../web/search.ts";
import { webSearchPage } from "./pages/web-search.ts";
import { readFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { CredentialVerdict } from "../agent/check-credential.ts";
import type { AuditLog } from "../audit/log.ts";
import type { AutoBackupSwitch } from "../backup/auto-backup.ts";
import type { BackupStore } from "../backup/store.ts";
import type { StrictMode } from "../settings/strict-mode.ts";
import type { Confirmation } from "../confirm/confirmation.ts";
import type { Auth } from "./auth.ts";
import { cookie, hostName, isSecure, page, plain, queryValue, readCookie, readForm, redirect, send, sentFromThisPage, type Reply } from "./http.ts";
import type { Views } from "./snapshots.ts";
import { loginPage, setupPage } from "./pages/auth.ts";
import { claudePage, KEY_START, type ClaudeKind, type ClaudeStatus } from "./pages/claude.ts";
import { historyPage } from "./pages/history.ts";
import { homePage } from "./pages/home.ts";
import { accountRoutes } from "./routes/account.ts";
import { talkRoutes } from "./routes/talk.ts";
import type { Talk } from "./talk.ts";
import type { SpeechToText } from "../speech/stt.ts";
import type { TextToSpeech } from "../speech/tts.ts";
import { connectorRoutes, type ConnectorsDeps } from "./routes/connectors.ts";
import { approvalRoutes } from "./routes/approvals.ts";
import { backupRoutes } from "./routes/backup.ts";
import type { Context, Handler } from "./routes/context.ts";
import { whatItKnowsPage } from "./pages/what-it-knows.ts";

export type { ClaudeKind } from "./pages/claude.ts";

/** Where the Claude credential lives. The Dashboard only writes it and asks whether it is there; it never reads it back. */
export interface ClaudeConnection {
  status(): ClaudeStatus;
  save(kind: ClaudeKind, value: string): void;
  /** Tries a key that is not saved yet with one tiny request. */
  check(kind: ClaudeKind, value: string): Promise<CredentialVerdict>;
}

export interface DashboardDeps {
  auth: Auth;
  claude: ClaudeConnection;
  backups: BackupStore;
  autoBackup: AutoBackupSwitch;
  webSearch: Pick<WebSearch, "status" | "set">;
  /** Removes one fact or learned skill the owner clicked away. False when there is no such thing. */
  forget: (kind: "fact" | "skill", name: string) => boolean;
  /** The apps AssistAnt can use: what is added, how to check and change them, and whether a key is saved. */
  connectors: Pick<ConnectorsDeps, "store" | "setup" | "secrets" | "drafts" | "notes">;
  strict: StrictMode;
  /** Answers to the one waiting change (approve or refuse it by id), and the start of a change the owner asks for on a page. */
  actions: Pick<Confirmation, "approveOnDashboard" | "denyOnDashboard" | "propose">;
  talk: Talk;
  /** Turns a recording from the Talk page into words. Without it the microphone says the speech engine is not running. */
  speech?: SpeechToText;
  /** The voice that reads answers aloud; without it the page uses the browser's own voice. */
  tts?: TextToSpeech;
  /** The port the Dashboard is published on, shown in the help about secure addresses. */
  hostPort?: string;
  /** Fresh snapshots of the running assistant, asked for when a page is opened. */
  views: Views;
  now: () => number;
  /** The owner's time zone, for "Today 18:42". */
  timeZone: string;
  /** Every login, log out and key change is written here. */
  audit?: AuditLog;
  /** Extra names the Dashboard answers to, for example the Tailscale name. Localhost always works. */
  allowedHosts: string[];
  /** The owner's Tailscale login. When a request comes through Tailscale Serve, it must be this person. */
  ownerTailscaleLogin?: string;
}

const STYLE = readFileSync(new URL("./style.css", import.meta.url), "utf8");
const TALK_SCRIPT = readFileSync(new URL("./talk.js", import.meta.url), "utf8");
const ICON = readFileSync(new URL("./icon.svg", import.meta.url), "utf8");
const LOCAL_HOSTS = ["localhost", "127.0.0.1", "[::1]"];
/** Sent by the page's script with its token in a header, not as a form. */
const SCRIPT_PATHS = new Set(["/talk/voice", "/talk/say"]);
const KEY_SHAPE = /^[A-Za-z0-9_-]{30,512}$/;
const WEEK = 7 * 24 * 60 * 60;
const YEAR = 365 * 24 * 60 * 60;

/** The Dashboard's request handler. It holds no state of its own; sessions and the login live in `auth`. */
export function createDashboard(deps: DashboardDeps): (req: IncomingMessage, res: ServerResponse) => void {
  const { auth } = deps;
  const hosts = new Set([...LOCAL_HOSTS, ...deps.allowedHosts.map((h) => h.toLowerCase())]);
  const record = (op: string, outcome: string, detail?: unknown): void => deps.audit?.record({ kind: "dashboard", op, outcome, ...(detail === undefined ? {} : { detail }) });

  const loginCookies = (ctx: Context, sessionId: string, deviceId: string | undefined, stay = true): string[] => [
    cookie("sid", sessionId, { secure: ctx.secure, ...(stay ? { maxAgeSeconds: WEEK } : {}) }),
    ...(deviceId === undefined ? [] : [cookie("dev", deviceId, { secure: ctx.secure, maxAgeSeconds: YEAR })]),
  ];

  // ---- pages for someone who is not logged in ----

  const showSetup: Handler = () => page(200, setupPage());
  const createLogin: Handler = async (ctx) => {
    const { username = "", password = "", password2 = "" } = ctx.form;
    if (password !== password2) return page(400, setupPage({ username, repeatError: "The two passwords are different. Type both again." }));
    const made = await auth.createLogin(username, password);
    if (!made.ok) return page(400, setupPage({ username, ...(made.field === "username" ? { usernameError: made.problem } : { passwordError: made.problem }) }));
    record("create_login", "ok");
    return redirect("/claude", loginCookies(ctx, made.sessionId, made.deviceId));
  };

  const showLogin: Handler = (ctx) => page(200, loginPage({ loggedOut: queryValue(ctx.req, "out") === "1" }));
  const logIn: Handler = async (ctx) => {
    const username = ctx.form["username"] ?? "";
    const stay = ctx.form["remember"] === "on";
    const result = await auth.logIn(username, ctx.form["password"] ?? "", readCookie(ctx.req, "__Host-dev", "dev"), stay);
    if (!result.ok) {
      record("log_in", "refused");
      return page(401, loginPage({ username, error: result.problem, stay }));
    }
    record("log_in", "ok");
    return redirect("/", loginCookies(ctx, result.sessionId, result.deviceId, stay));
  };

  // ---- pages for the owner ----

  const logOut: Handler = (ctx) => {
    auth.logOut(ctx.sessionId!);
    record("log_out", "ok");
    return redirect("/login?out=1", [cookie("sid", "", { secure: ctx.secure, maxAgeSeconds: 0 })]);
  };
  const showClaude: Handler = (ctx) => page(200, claudePage(deps.claude.status(), ctx.chrome!, undefined, queryValue(ctx.req, "result")));
  let checkingKey = false; // each check starts a Claude process, so only one runs at a time
  const saveClaudeKey: Handler = async (ctx) => {
    const kind: ClaudeKind = ctx.form["kind"] === "api" ? "api" : "subscription";
    const key = (ctx.form["key"] ?? "").trim();
    if (!key.startsWith(KEY_START[kind]) || !KEY_SHAPE.test(key)) {
      const text = `That doesn't look like the right key. It should start with ${KEY_START[kind]}. Copy the whole key and try again.`;
      return page(400, claudePage(deps.claude.status(), ctx.chrome!, { kind, text }));
    }
    if (checkingKey) return page(409, claudePage(deps.claude.status(), ctx.chrome!, { kind, text: "AssistAnt is still checking a key. Wait a few seconds and try again." }));
    checkingKey = true;
    let verdict;
    try {
      verdict = await deps.claude.check(kind, key);
    } finally {
      checkingKey = false;
    }
    if (verdict === "refused") {
      record("save_claude_key", "refused", { kind });
      return page(400, claudePage(deps.claude.status(), ctx.chrome!, { kind, text: "Claude did not accept this key, so it was not saved. Make a new one and paste all of it." }));
    }
    record("save_claude_key", "ok", { kind, checked: verdict === "ok" }); // the key itself is never written down
    deps.claude.save(kind, key);
    return redirect(`/claude?result=${verdict === "ok" ? "accepted" : "unchecked"}`);
  };

  const open: Record<string, Handler> = { "GET /setup": showSetup, "POST /setup": createLogin, "GET /login": showLogin, "POST /login": logIn };
  const nameIfOn = (id: string): string | undefined => {
    const { store } = deps.connectors;
    return store.records().some((r) => r.id === id && r.enabled) ? store.catalogue().find((c) => c.id === id)?.name : undefined;
  };

  const owner: Record<string, Handler> = {
    "POST /logout": logOut,
    "GET /web-search": (ctx) => page(200, webSearchPage(deps.views.overview().web, ctx.chrome!)),
    "POST /web-search": async (ctx) => {
      const on = ctx.form["on"] === "yes";
      await deps.webSearch.set(on);
      record(on ? "web_search_on" : "web_search_off", "ok");
      return redirect("/web-search");
    },
    "GET /": (ctx) => page(200, homePage(deps.claude.status(), deps.views.overview(), { now: deps.now(), timeZone: deps.timeZone }, ctx.chrome!)),
    "GET /what-it-knows": (ctx) => page(200, whatItKnowsPage(deps.views.knowledge(), queryValue(ctx.req, "all") === "1", ctx.chrome!, queryValue(ctx.req, "result"))),
    "POST /what-it-knows/remove": (ctx) => {
      const kind = ctx.form["kind"];
      if (kind !== "fact" && kind !== "skill") return plain(400, "That cannot be removed.");
      const name = ctx.form["name"] ?? "";
      const removed = deps.forget(kind, name);
      record(`forget_${kind}`, removed ? "ok" : "failed", { name: name.slice(0, 80) });
      const all = queryValue(ctx.req, "all") === "1" ? "all=1&" : "";
      return redirect(`/what-it-knows?${all}result=${removed ? "removed" : "missing"}`);
    },
    ...talkRoutes(deps.talk, deps.speech, deps.tts, deps.hostPort ?? "8787", () => deps.views.waiting()?.where === "voice", deps.now),
    ...approvalRoutes({ strict: deps.strict, propose: deps.actions.propose, actions: deps.actions, views: deps.views, now: deps.now, record, nameIfOn }),
    ...connectorRoutes({ ...deps.connectors, actions: deps.actions, record }),
    ...accountRoutes({ auth, record }),
    ...backupRoutes({ backups: deps.backups, autoBackup: deps.autoBackup, propose: deps.actions.propose, now: deps.now, timeZone: deps.timeZone, record }),
    "GET /history": (ctx) => page(200, historyPage(deps.views.history(), deps.now(), deps.timeZone, ctx.chrome!)),
    "GET /claude": showClaude,
    "POST /claude": saveClaudeKey,
  };

  async function route(req: IncomingMessage): Promise<Reply> {
    const path = new URL(req.url ?? "/", "http://dashboard").pathname;
    const method = req.method ?? "GET";

    // Who is asking, and from where.
    if (!hosts.has(hostName(req.headers.host))) return plain(421, "This address is not allowed.");
    const tailscaleUser = req.headers["tailscale-user-login"];
    if (tailscaleUser && deps.ownerTailscaleLogin && String(tailscaleUser).toLowerCase() !== deps.ownerTailscaleLogin.toLowerCase()) return plain(403, "This Dashboard belongs to someone else.");
    if (method === "GET" && path === "/icon.svg") return { status: 200, body: ICON, type: "image/svg+xml" };
    if (method === "GET" && path === "/style.css") return { status: 200, body: STYLE, type: "text/css; charset=utf-8" };
    if (method === "GET" && path === "/talk.js") return { status: 200, body: TALK_SCRIPT, type: "text/javascript; charset=utf-8" };
    if (method !== "GET" && method !== "POST") return plain(405, "Method not allowed.");

    const ctx: Context = { req, form: {}, secure: isSecure(req) };
    if (method === "POST") {
      if (!sentFromThisPage(req)) return plain(403, "This form was not sent from the Dashboard.");
      // A recording is not a form: its handler reads it, after the login and the token have been checked.
      if (!SCRIPT_PATHS.has(path)) {
        const body = await readForm(req);
        if (!body.ok) return plain(body.status, body.status === 413 ? "That form is too big." : "That form is not in the right format.");
        ctx.form = body.form;
      }
    }
    const key = `${method} ${path}`;

    // Before there is a login, the only page is the one that creates it.
    if (!auth.hasLogin()) return path === "/setup" ? open[key]?.(ctx) ?? plain(405, "Method not allowed.") : redirect("/setup");
    if (path === "/setup") return redirect("/login");

    const sessionId = readCookie(req, "__Host-sid", "sid");
    const session = auth.session(sessionId);
    if (path === "/login") return session && method === "GET" ? redirect("/") : open[key]?.(ctx) ?? plain(405, "Method not allowed.");
    if (!session || !sessionId) return redirect("/login");

    ctx.sessionId = sessionId;
    ctx.chrome = { csrf: session.csrf, waiting: deps.views.waiting() ? 1 : 0 };
    const token = SCRIPT_PATHS.has(path) ? req.headers["x-csrf-token"] : ctx.form["csrf"];
    if (method === "POST" && !auth.checkCsrf(sessionId, typeof token === "string" ? token : undefined)) return plain(403, "This form has expired. Go back, reload the page and try again.");
    const handler = owner[key];
    if (handler) return handler(ctx);
    return Object.keys(owner).some((k) => k.endsWith(` ${path}`)) ? plain(405, "Method not allowed.") : plain(404, "There is no such page.");
  }

  return (req, res) => {
    route(req)
      .catch((): Reply => plain(500, "Something went wrong. Please try again."))
      .then((reply) => send(res, reply))
      .catch(() => res.destroy());
  };
}
