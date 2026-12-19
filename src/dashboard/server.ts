import { readFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Auth } from "./auth.ts";
import { appPage, authPage, esc, field } from "./html.ts";

export type ClaudeKind = "subscription" | "api";

/** Where the Claude credential lives. The Dashboard only writes it and asks whether it is there; it never reads it back. */
export interface ClaudeConnection {
  status(): { connected: false } | { connected: true; kind: ClaudeKind };
  save(kind: ClaudeKind, value: string): void;
}

export interface DashboardDeps {
  auth: Auth;
  claude: ClaudeConnection;
  /** Extra names the Dashboard answers to, for example the Tailscale name. Localhost always works. */
  allowedHosts: string[];
}

const MAX_BODY = 16 * 1024;
const MAX_DRAIN = 1024 * 1024;
const STYLE = readFileSync(new URL("./style.css", import.meta.url), "utf8");
const LOCAL_HOSTS = ["localhost", "127.0.0.1", "[::1]"];

const KEY_START: Record<ClaudeKind, string> = { subscription: "sk-ant-oat01-", api: "sk-ant-api" };
const MIN_KEY_LENGTH = 30;

const SECURITY_HEADERS: Record<string, string> = {
  "content-security-policy": "default-src 'none'; style-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'; script-src 'none'",
  "x-content-type-options": "nosniff",
  "cache-control": "no-store",
  "referrer-policy": "no-referrer",
};

type Form = Record<string, string>;

interface Reply {
  status: number;
  body?: string;
  type?: string;
  location?: string;
  cookie?: string;
}

const html = (status: number, body: string): Reply => ({ status, body, type: "text/html; charset=utf-8" });
const redirect = (location: string, cookie?: string): Reply => ({ status: 303, location, ...(cookie ? { cookie } : {}) });
const plain = (status: number, text: string): Reply => ({ status, body: text, type: "text/plain; charset=utf-8" });

const hostOf = (header: string | undefined): string => (header ?? "").toLowerCase().replace(/:\d+$/, "");

/** The host of an Origin header, or undefined when it is not a real address (a page from a file or a sandbox sends "null"). */
function originHost(origin: string): string | undefined {
  try {
    return hostOf(new URL(origin).host);
  } catch {
    return undefined;
  }
}

function cookieValue(header: string | undefined, name: string): string | undefined {
  for (const part of (header ?? "").split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return rest.join("=");
  }
  return undefined;
}

type Body = { ok: true; form: Form } | { ok: false };

async function readForm(req: IncomingMessage): Promise<Body> {
  let size = 0;
  let tooBig = false;
  const chunks: Buffer[] = [];
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > MAX_DRAIN) {
      req.destroy();
      return { ok: false };
    }
    if (size > MAX_BODY) tooBig = true;
    else chunks.push(chunk);
  }
  if (tooBig) return { ok: false };
  return { ok: true, form: Object.fromEntries(new URLSearchParams(Buffer.concat(chunks).toString("utf8"))) };
}

const setupForm = (values: { username?: string; passwordError?: string; usernameError?: string; repeatError?: string } = {}): string => `<p class="kicker">Step 1 of 3</p>
<h1>Create your login</h1>
<p class="intro">You need it to open the AssistAnt Dashboard, where the assistant is set up. Only someone with this login can change the setup.</p>
<form class="form" method="post" action="/setup">
${field({ name: "username", label: "Username", hint: "Any name, for example your first name.", autocomplete: "username", value: values.username ?? "", ...(values.usernameError ? { error: values.usernameError } : {}) }, "u")}
${field({ name: "password", label: "Password", hint: "At least 12 characters.", type: "password", autocomplete: "new-password", ...(values.passwordError ? { error: values.passwordError } : {}) }, "p")}
${field({ name: "password2", label: "Repeat password", type: "password", autocomplete: "new-password", ...(values.repeatError ? { error: values.repeatError } : {}) }, "p2")}
<div class="actions"><button class="btn btn-primary" type="submit">Create login</button></div>
</form>
<p class="footnote">Keep the password somewhere safe. If you forget it, the person who installed AssistAnt can reset it.</p>`;

const loginForm = (username = "", error?: string): string => `<h1>Log in</h1>
<form class="form" method="post" action="/login">
${field({ name: "username", label: "Username", autocomplete: "username", value: username }, "u")}
${field({ name: "password", label: "Password", type: "password", autocomplete: "current-password", ...(error ? { error } : {}) }, "p")}
<div class="actions"><button class="btn btn-primary" type="submit">Log in</button></div>
</form>`;

function claudePage(deps: DashboardDeps, csrf: string, problem?: { kind: ClaudeKind; text: string }): string {
  const status = deps.claude.status();
  const state = status.connected
    ? `<span>Connected</span><span class="hint">${status.kind === "subscription" ? "With your Claude subscription." : "With a pay-per-use key."} To change it, paste a new key below.</span>`
    : `<span>Not connected</span><span class="hint">AssistAnt can't answer until Claude is connected.</span>`;
  const keyField = (kind: ClaudeKind, label: string, hint: string): string =>
    field({ name: "key", label, hint, type: "password", ...(problem?.kind === kind ? { error: problem.text } : {}) }, `key-${kind}`);
  return `<header class="page-head"><h1>Claude</h1>
<p class="intro">AssistAnt uses Claude to understand what you say and to answer. Connect your Claude account once.</p></header>
<div class="group"><div class="row"><span class="k">Claude</span><span class="v">${state}</span></div></div>
<section class="group">
<h2>With a Claude subscription</h2>
<p class="group-intro">Recommended if you pay for Claude Pro or Max. You need a Mac or PC for about five minutes.</p>
<ol class="steps">
<li><span>Install Claude Code on a Mac or PC.</span></li>
<li><span>Open Terminal (Mac) or PowerShell (Windows). Type <code>claude setup-token</code> and press Enter.</span></li>
<li><span>Your browser opens. Log in to Claude and allow access.</span></li>
<li><span>Back in Terminal or PowerShell, copy the long key it shows. It starts with <code>${KEY_START.subscription}</code>.</span></li>
</ol>
<form class="form" method="post" action="/claude">
<input type="hidden" name="csrf" value="${esc(csrf)}"><input type="hidden" name="kind" value="subscription">
${keyField("subscription", "Key", "Paste all of it. It is saved only on the computer AssistAnt runs on.")}
<div class="actions"><button class="btn btn-primary" type="submit">Connect</button></div>
</form>
</section>
<section class="group">
<h2>Or pay per use</h2>
<p class="group-intro">For a Claude Console account, billed for each request. In the Console, open API keys and create a key. It starts with <code>${KEY_START.api}</code>.</p>
<form class="form" method="post" action="/claude">
<input type="hidden" name="csrf" value="${esc(csrf)}"><input type="hidden" name="kind" value="api">
${keyField("api", "API key", "Saved only on the computer AssistAnt runs on.")}
<div class="actions"><button class="btn" type="submit">Connect</button></div>
</form>
</section>`;
}

/** The Dashboard's request handler. It holds no state of its own; sessions and the login live in `auth`. */
export function createDashboard(deps: DashboardDeps): (req: IncomingMessage, res: ServerResponse) => void {
  const { auth } = deps;
  const hosts = new Set([...LOCAL_HOSTS, ...deps.allowedHosts.map((h) => h.toLowerCase())]);

  const sessionCookie = (id: string): string => `sid=${id}; HttpOnly; SameSite=Strict; Path=/; Max-Age=604800`;
  const endedCookie = "sid=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0";

  async function route(req: IncomingMessage): Promise<Reply> {
    const url = new URL(req.url ?? "/", "http://dashboard");
    const path = url.pathname;
    const method = req.method ?? "GET";

    if (!hosts.has(hostOf(req.headers.host))) return plain(421, "This address is not allowed.");
    if (method === "GET" && path === "/style.css") return { status: 200, body: STYLE, type: "text/css; charset=utf-8" };
    if (method !== "GET" && method !== "POST") return plain(405, "Method not allowed.");

    let form: Form = {};
    if (method === "POST") {
      const origin = req.headers.origin;
      if (origin && originHost(origin) !== hostOf(req.headers.host)) return plain(403, "This form was sent from another site.");
      if (req.headers["sec-fetch-site"] === "cross-site") return plain(403, "This form was sent from another site.");
      const body = await readForm(req);
      if (!body.ok) return plain(413, "That form is too big.");
      form = body.form;
    }

    const sessionId = cookieValue(req.headers.cookie, "sid");
    const session = auth.session(sessionId);

    if (!auth.hasLogin()) {
      if (path !== "/setup") return redirect("/setup");
      if (method === "GET") return html(200, authPage("Create your login", setupForm()));
      const { username = "", password = "", password2 = "" } = form;
      if (password !== password2) return html(400, authPage("Create your login", setupForm({ username, repeatError: "The two passwords are different. Type both again." })));
      const made = auth.createLogin(username, password);
      if (!made.ok) {
        const bad = /name/i.test(made.problem) ? { usernameError: made.problem } : { passwordError: made.problem };
        return html(400, authPage("Create your login", setupForm({ username, ...bad })));
      }
      const loggedIn = auth.logIn(username, password);
      return redirect("/claude", loggedIn.ok ? sessionCookie(loggedIn.sessionId) : undefined);
    }

    if (path === "/setup") return redirect("/login");
    if (path === "/login") {
      if (session) return redirect("/");
      if (method === "GET") return html(200, authPage("Log in", loginForm()));
      const result = auth.logIn(form["username"] ?? "", form["password"] ?? "");
      if (result.ok) return redirect("/", sessionCookie(result.sessionId));
      return html(401, authPage("Log in", loginForm(form["username"] ?? "", result.problem)));
    }

    if (!session || !sessionId) return redirect("/login");

    if (method === "POST" && !auth.checkCsrf(sessionId, form["csrf"])) return plain(403, "This form has expired. Go back, reload the page and try again.");

    if (path === "/logout") {
      if (method !== "POST") return plain(405, "Method not allowed.");
      auth.logOut(sessionId);
      return redirect("/login", endedCookie);
    }
    if (path === "/") return redirect("/claude");
    if (path === "/claude") {
      if (method === "GET") return html(200, appPage("Claude", "/claude", session.csrf, claudePage(deps, session.csrf)));
      const kind: ClaudeKind = form["kind"] === "api" ? "api" : "subscription";
      const key = (form["key"] ?? "").trim();
      if (!key.startsWith(KEY_START[kind]) || key.length < MIN_KEY_LENGTH) {
        const text = `That doesn't look like the right key. It should start with ${KEY_START[kind]}. Copy the whole key and try again.`;
        return html(400, appPage("Claude", "/claude", session.csrf, claudePage(deps, session.csrf, { kind, text })));
      }
      deps.claude.save(kind, key);
      return redirect("/claude");
    }
    return plain(404, "There is no such page.");
  }

  return (req, res) => {
    route(req)
      .catch((): Reply => plain(500, "Something went wrong. Please try again."))
      .then((reply) => {
        res.writeHead(reply.status, {
          ...SECURITY_HEADERS,
          ...(reply.type ? { "content-type": reply.type } : {}),
          ...(reply.location ? { location: reply.location } : {}),
          ...(reply.cookie ? { "set-cookie": reply.cookie } : {}),
        });
        res.end(reply.body ?? "");
      });
  };
}
