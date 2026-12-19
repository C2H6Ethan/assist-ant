import { readFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { AuditLog } from "../audit/log.ts";
import type { BackupStore } from "../backup/store.ts";
import type { Confirmation } from "../confirm/confirmation.ts";
import type { Auth } from "./auth.ts";
import type { Chrome } from "./html.ts";
import { cookie, hostName, isSecure, page, plain, queryValue, readCookie, readForm, redirect, send, sentFromThisPage, type Form, type Reply } from "./http.ts";
import type { Views } from "./snapshots.ts";
import { loginPage, setupPage } from "./pages/auth.ts";
import { backupPage } from "./pages/backup.ts";
import { claudePage, KEY_START, type ClaudeKind, type ClaudeStatus } from "./pages/claude.ts";
import { connectorsPage } from "./pages/connectors.ts";
import { historyPage } from "./pages/history.ts";
import { homePage } from "./pages/home.ts";
import { needsYourOkPage } from "./pages/needs-your-ok.ts";
import { whatItKnowsPage } from "./pages/what-it-knows.ts";

export type { ClaudeKind } from "./pages/claude.ts";

/** Where the Claude credential lives. The Dashboard only writes it and asks whether it is there; it never reads it back. */
export interface ClaudeConnection {
  status(): ClaudeStatus;
  save(kind: ClaudeKind, value: string): void;
}

export interface DashboardDeps {
  auth: Auth;
  claude: ClaudeConnection;
  backups: BackupStore;
  /** Answers to the one waiting change. The Dashboard may only approve or refuse it, by its id. */
  actions: Pick<Confirmation, "approveOnDashboard" | "denyOnDashboard">;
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
const LOCAL_HOSTS = ["localhost", "127.0.0.1", "[::1]"];
const KEY_SHAPE = /^[A-Za-z0-9_-]{30,512}$/;
const WEEK = 7 * 24 * 60 * 60;
const YEAR = 365 * 24 * 60 * 60;

/** What one request knows once the guards have passed. */
interface Context {
  req: IncomingMessage;
  form: Form;
  secure: boolean;
  sessionId?: string;
  chrome?: Chrome;
}
type Handler = (ctx: Context) => Reply | Promise<Reply>;

/** The Dashboard's request handler. It holds no state of its own; sessions and the login live in `auth`. */
export function createDashboard(deps: DashboardDeps): (req: IncomingMessage, res: ServerResponse) => void {
  const { auth } = deps;
  const hosts = new Set([...LOCAL_HOSTS, ...deps.allowedHosts.map((h) => h.toLowerCase())]);
  const record = (op: string, outcome: string, detail?: unknown): void => deps.audit?.record({ kind: "dashboard", op, outcome, ...(detail === undefined ? {} : { detail }) });

  const loginCookies = (ctx: Context, sessionId: string, deviceId: string): string[] => [
    cookie("sid", sessionId, { secure: ctx.secure, maxAgeSeconds: WEEK }),
    cookie("dev", deviceId, { secure: ctx.secure, maxAgeSeconds: YEAR }),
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

  const showLogin: Handler = () => page(200, loginPage());
  const logIn: Handler = async (ctx) => {
    const username = ctx.form["username"] ?? "";
    const result = await auth.logIn(username, ctx.form["password"] ?? "", readCookie(ctx.req, "__Host-dev", "dev"));
    if (!result.ok) {
      record("log_in", "refused");
      return page(401, loginPage(username, result.problem));
    }
    record("log_in", "ok");
    return redirect("/", loginCookies(ctx, result.sessionId, result.deviceId));
  };

  // ---- pages for the owner ----

  const logOut: Handler = (ctx) => {
    auth.logOut(ctx.sessionId!);
    record("log_out", "ok");
    return redirect("/login", [cookie("sid", "", { secure: ctx.secure, maxAgeSeconds: 0 })]);
  };
  const showClaude: Handler = (ctx) => page(200, claudePage(deps.claude.status(), ctx.chrome!));
  const saveClaudeKey: Handler = (ctx) => {
    const kind: ClaudeKind = ctx.form["kind"] === "api" ? "api" : "subscription";
    const key = (ctx.form["key"] ?? "").trim();
    if (!key.startsWith(KEY_START[kind]) || !KEY_SHAPE.test(key)) {
      const text = `That doesn't look like the right key. It should start with ${KEY_START[kind]}. Copy the whole key and try again.`;
      return page(400, claudePage(deps.claude.status(), ctx.chrome!, { kind, text }));
    }
    record("save_claude_key", "ok", { kind }); // the key itself is never written down
    deps.claude.save(kind, key);
    return redirect("/claude");
  };

  const showNeedsYourOk: Handler = (ctx) => page(200, needsYourOkPage(deps.views.waiting(), queryValue(ctx.req, "result"), deps.now(), ctx.chrome!));
  const decide = (verb: "approve" | "deny"): Handler => async (ctx) => {
    const id = ctx.form["id"] ?? "";
    record(`${verb}_action`, "ok", { id });
    const outcome = await (verb === "approve" ? deps.actions.approveOnDashboard(id) : deps.actions.denyOnDashboard(id));
    return redirect(`/needs-your-ok?result=${outcome.handled ? (verb === "approve" ? "approved" : "denied") : "gone"}`);
  };

  const backupView = (ctx: Context, extra: { result?: string; problem?: string } = {}) => ({ backups: deps.backups.list(), folder: deps.backups.folder, now: deps.now(), timeZone: deps.timeZone, result: queryValue(ctx.req, "result"), ...extra });
  const showBackup: Handler = (ctx) => page(200, backupPage(backupView(ctx), ctx.chrome!));
  const createBackup: Handler = (ctx) => {
    try {
      const made = deps.backups.create();
      record("create_backup", "ok", { name: made.name });
    } catch (error) {
      return page(400, backupPage(backupView(ctx, { problem: error instanceof Error ? error.message : "The backup could not be made." }), ctx.chrome!));
    }
    return redirect("/backup?result=made");
  };
  const downloadBackup: Handler = (ctx) => {
    const name = queryValue(ctx.req, "name") ?? "";
    const path = deps.backups.pathOf(name);
    if (!path) return plain(404, "There is no such backup.");
    record("download_backup", "ok", { name });
    return { status: 200, file: { path, name } };
  };

  const open: Record<string, Handler> = { "GET /setup": showSetup, "POST /setup": createLogin, "GET /login": showLogin, "POST /login": logIn };
  const owner: Record<string, Handler> = {
    "POST /logout": logOut,
    "GET /": (ctx) => page(200, homePage(deps.claude.status(), deps.views.overview(), ctx.chrome!)),
    "GET /what-it-knows": (ctx) => page(200, whatItKnowsPage(deps.views.knowledge(), queryValue(ctx.req, "all") === "1", ctx.chrome!)),
    "GET /needs-your-ok": showNeedsYourOk,
    "POST /needs-your-ok/approve": decide("approve"),
    "POST /needs-your-ok/deny": decide("deny"),
    "GET /backup": showBackup,
    "POST /backup/create": createBackup,
    "GET /backup/download": downloadBackup,
    "GET /history": (ctx) => page(200, historyPage(deps.views.history(), deps.now(), deps.timeZone, ctx.chrome!)),
    "GET /connectors": (ctx) => page(200, connectorsPage(deps.views.overview(), ctx.chrome!)),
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
    if (method === "GET" && path === "/style.css") return { status: 200, body: STYLE, type: "text/css; charset=utf-8" };
    if (method !== "GET" && method !== "POST") return plain(405, "Method not allowed.");

    const ctx: Context = { req, form: {}, secure: isSecure(req) };
    if (method === "POST") {
      if (!sentFromThisPage(req)) return plain(403, "This form was not sent from the Dashboard.");
      const body = await readForm(req);
      if (!body.ok) return plain(body.status, body.status === 413 ? "That form is too big." : "That form is not in the right format.");
      ctx.form = body.form;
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
    if (method === "POST" && !auth.checkCsrf(sessionId, ctx.form["csrf"])) return plain(403, "This form has expired. Go back, reload the page and try again.");
    const handler = owner[key];
    if (handler) return handler(ctx);
    return Object.keys(owner).some((k) => k.endsWith(` ${path}`)) ? plain(405, "Method not allowed.") : plain(404, "There is no such page.");
  }

  return (req, res) => {
    route(req)
      .catch((): Reply => plain(500, "Something went wrong. Please try again."))
      .then((reply) => send(res, reply));
  };
}
