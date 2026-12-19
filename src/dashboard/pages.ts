import { appPage, authPage, esc, field, postForm } from "./html.ts";
import type { History, Knowledge, Overview } from "./overview.ts";

export type ClaudeKind = "subscription" | "api";
export type ClaudeStatus = { connected: false } | { connected: true; kind: ClaudeKind };

/** How a key of each kind starts. The page tells the owner, and the server checks it. */
export const KEY_START: Record<ClaudeKind, string> = { subscription: "sk-ant-oat01-", api: "sk-ant-api" };

export interface SetupValues {
  username?: string;
  usernameError?: string;
  passwordError?: string;
  repeatError?: string;
}

export const setupPage = (values: SetupValues = {}): string =>
  authPage(
    "Create your login",
    `<p class="kicker">Step 1 of 3</p>
<h1>Create your login</h1>
<p class="intro">You need it to open the AssistAnt Dashboard, where the assistant is set up. Only someone with this login can change the setup.</p>
${postForm(
  "/setup",
  undefined,
  [
    field({ name: "username", label: "Username", hint: "Any name, for example your first name.", autocomplete: "username", value: values.username ?? "", ...(values.usernameError ? { error: values.usernameError } : {}) }, "username"),
    field({ name: "password", label: "Password", hint: "At least 12 characters.", type: "password", autocomplete: "new-password", ...(values.passwordError ? { error: values.passwordError } : {}) }, "password"),
    field({ name: "password2", label: "Repeat password", type: "password", autocomplete: "new-password", ...(values.repeatError ? { error: values.repeatError } : {}) }, "password2"),
  ].join("\n"),
  { label: "Create login" },
)}
<p class="footnote">Keep the password somewhere safe. If you forget it, the person who installed AssistAnt can reset it (install guide, “Reset the password”).</p>`,
  );

export const loginPage = (username = "", error?: string): string =>
  authPage(
    "Log in",
    `<h1>Log in</h1>
<p class="intro">Log in to the AssistAnt Dashboard.</p>
${postForm(
  "/login",
  undefined,
  [
    field({ name: "username", label: "Username", autocomplete: "username", value: username }, "username"),
    field({ name: "password", label: "Password", type: "password", autocomplete: "current-password", ...(error ? { error } : {}) }, "password"),
  ].join("\n"),
  { label: "Log in" },
)}
<p class="footnote">Forgot your password? The person who installed AssistAnt can reset it (install guide, “Reset the password”).</p>`,
  );

const STATE: Record<ClaudeKind, string> = { subscription: "with your Claude subscription", api: "with a pay-per-use key" };

export function claudePage(status: ClaudeStatus, csrf: string, problem?: { kind: ClaudeKind; text: string }): string {
  const state = status.connected
    ? `<span>Key saved</span><span class="hint">AssistAnt will use Claude ${STATE[status.kind]}. If Claude does not accept it, AssistAnt tells you. To change it, paste a new key below.</span>`
    : `<span>Not connected</span><span class="hint">AssistAnt can't answer until Claude is connected.</span>`;
  const keyForm = (kind: ClaudeKind, label: string, hint: string, primary: boolean): string =>
    postForm(
      "/claude",
      csrf,
      `<input type="hidden" name="kind" value="${kind}">\n${field({ name: "key", label, hint, type: "password", ...(problem?.kind === kind ? { error: problem.text } : {}) }, `key-${kind}`)}`,
      { label: "Connect", primary },
    );
  return appPage(
    "Claude",
    "/claude",
    csrf,
    `<header class="page-head"><h1>Claude</h1>
<p class="intro">AssistAnt uses Claude to understand what you say and to answer. Connect your Claude account once.</p></header>
<div class="group"><div class="row"><span class="k">Claude</span><span class="v">${state}</span></div></div>
<section class="group">
<h2>With a Claude subscription</h2>
<p class="group-intro">Recommended if you pay for Claude Pro or Max. You need a Mac or PC for about five minutes.</p>
<ol class="steps">
<li><span>Install Claude Code on a Mac or PC.</span></li>
<li><span>Open Terminal (Mac) or PowerShell (Windows). Type <code>claude setup-token</code> and press Enter.</span></li>
<li><span>Your browser opens. Log in to Claude and allow access.</span></li>
<li><span>Back in Terminal or PowerShell, copy the long key it shows. It starts with <code>${esc(KEY_START.subscription)}</code>.</span></li>
</ol>
${keyForm("subscription", "Key", "Paste all of it. It is saved only on the computer AssistAnt runs on.", true)}
</section>
<section class="group">
<h2>Or pay per use</h2>
<p class="group-intro">For a Claude Console account, billed for each request. In the Console, open API keys and create a key. It starts with <code>${esc(KEY_START.api)}</code>.</p>
${keyForm("api", "API key", "Saved only on the computer AssistAnt runs on.", false)}
</section>`,
  );
}

interface Row {
  label: string;
  state: string;
  hint?: string;
  href?: string;
  /** Something is wrong or needs attention: shown first. */
  problem?: boolean;
}

const rowHtml = (r: Row): string => {
  const inner = `<span class="k">${esc(r.label)}</span><span class="v"><span>${esc(r.state)}</span>${r.hint ? `<span class="hint">${esc(r.hint)}</span>` : ""}</span>`;
  return r.href ? `<a class="row" href="${esc(r.href)}">${inner}</a>` : `<div class="row">${inner}</div>`;
};

const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

export function homePage(claude: ClaudeStatus, overview: Overview, csrf: string): string {
  const { web, requestsToday: today, knows, connectors } = overview;
  const rows: Row[] = [
    claude.connected
      ? { label: "Claude", state: "Key saved", hint: `Used ${STATE[claude.kind]}.`, href: "/claude" }
      : { label: "Claude", state: "Not connected", hint: "AssistAnt can't answer until Claude is connected. Add your key.", href: "/claude", problem: true },
    !web.configured
      ? { label: "Web search", state: "Not set up", hint: "Looking things up online needs the browser that comes with the install guide's web option." }
      : web.enabled
        ? { label: "Web search", state: "On", hint: "It can look things up online, such as a menu." }
        : { label: "Web search", state: "Off", hint: `The safety check failed: ${web.problems.join(" ") || "the browser did not answer."}`, problem: true },
    today.used >= today.limit
      ? { label: "Requests today", state: "Daily limit reached", hint: `${today.used} of ${today.limit}. AssistAnt answers again after midnight.`, problem: true }
      : { label: "Requests today", state: `${today.used} of ${today.limit}` },
    connectors.length === 0
      ? { label: "Connectors", state: "None yet", href: "/connectors" }
      : { label: "Connectors", state: plural(connectors.length, "connector"), hint: connectors.map((c) => c.title).join(", "), href: "/connectors" },
    { label: "What it knows", state: `${plural(knows.facts, "fact")}, ${plural(knows.skills, "skill")}, ${plural(knows.watches, "watch", "watches")}` },
  ];
  const ordered = [...rows.filter((r) => r.problem), ...rows.filter((r) => !r.problem)];
  return appPage(
    "Home",
    "/",
    csrf,
    `<header class="page-head"><h1>Home</h1>
<p class="intro">Talk to AssistAnt in Telegram, or say “Hey Jarvis” near a room speaker. This Dashboard is for setup; you rarely need it.</p></header>
<div class="group">
${ordered.map(rowHtml).join("\n")}
</div>`,
  );
}

export function connectorsPage(overview: Overview, csrf: string): string {
  const list = overview.connectors.length
    ? `<div class="group">\n${overview.connectors
        .map((c) =>
          rowHtml({ label: c.title, state: "On", hint: `${plural(c.reads, "thing")} it can look up, ${plural(c.changes, "change")} that need your OK.` }),
        )
        .join("\n")}\n</div>`
    : `<div class="group"><div class="row"><span class="k">No connectors yet</span><span class="v"><span class="hint">A connector lets AssistAnt use an app you run, for example Sonarr to add shows. Adding one from the Dashboard comes soon.</span></span></div></div>`;
  return appPage(
    "Connectors",
    "/connectors",
    csrf,
    `<header class="page-head"><h1>Connectors</h1>
<p class="intro">Connectors let AssistAnt use apps you already run, such as Sonarr or Home Assistant. Each one can only do what is listed here, and every change needs your OK.</p></header>
${list}`,
  );
}

const LIST_LIMIT = 10;
const sentence = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);
const dayLabel = (day: string): string => new Date(`${day}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", timeZone: "UTC" });
const WATCH_STATE: Record<Knowledge["watches"][number]["state"], string> = { unknown: "Not checked yet", met: "Ready", not_met: "Waiting", broken: "Stopped working" };
const every = (minutes: number): string => (minutes % 60 === 0 ? (minutes === 60 ? "Checks every hour." : `Checks every ${minutes / 60} hours.`) : `Checks every ${minutes} minutes.`);

export function knowsPage(knowledge: Knowledge, showAll: boolean, csrf: string): string {
  const cut = <T,>(items: T[]): T[] => (showAll ? items : items.slice(0, LIST_LIMIT));
  const more = (count: number): string => (!showAll && count > LIST_LIMIT ? `<p><a href="/knows?all=1">Show all ${count}</a></p>` : "");
  const section = (title: string, intro: string, rows: Row[], total: number, empty: string): string =>
    `<section class="group">\n<h2>${esc(title)}</h2>\n<p class="group-intro">${esc(rows.length || total ? intro : empty)}</p>\n${rows.length ? `<div class="group">\n${rows.map(rowHtml).join("\n")}\n</div>` : ""}\n${more(total)}\n</section>`;
  const SKILL_ORIGIN = { learned: "Learned by AssistAnt.", authored: "Added by you." };
  return appPage(
    "What it knows",
    "/knows",
    csrf,
    `<header class="page-head"><h1>What it knows</h1>
<p class="intro">What AssistAnt remembers about you, the skills it uses and what it watches for you. To change something, tell it, for example “Forget my delivery area”.</p></header>
${section(
  "About you",
  `Saved only from your own words. ${knowledge.facts.length} ${knowledge.facts.length === 1 ? "fact" : "facts"}, the newest first.`,
  cut(knowledge.facts).map((f) => ({ label: sentence(f.key.replace(/_/g, " ")), state: f.text, hint: `You said it on ${dayLabel(f.savedOn)}.` })),
  knowledge.facts.length,
  "None yet. Tell it something to remember, for example “Remember that I live in Kreis 4”.",
)}
${section(
  "Skills",
  "Short how-to notes it follows. A skill can't give AssistAnt new powers.",
  cut(knowledge.skills).map((s) => ({ label: s.name, state: s.description, hint: SKILL_ORIGIN[s.origin] })),
  knowledge.skills.length,
  "None yet. AssistAnt learns them while it helps you.",
)}
${section(
  "Watches",
  "Checks it runs on a schedule. When something changes, it sends you a message. To stop one, say “Stop watching” and its name.",
  cut(knowledge.watches).map((w) => ({ label: w.name, state: WATCH_STATE[w.state], hint: every(w.everyMinutes), ...(w.state === "broken" ? { problem: true } : {}) })),
  knowledge.watches.length,
  "None yet. Ask, for example “Tell me when Andor season 2 is out”.",
)}`,
  );
}

/** "Today 18:42", "Yesterday 21:10" or "16 Dec, 09:05", in the owner's time zone. */
export function whenLabel(at: number, now: number, timeZone: string): string {
  const day = (ms: number): string => new Date(ms).toLocaleDateString("sv", { timeZone });
  const time = new Date(at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone });
  if (day(at) === day(now)) return `Today ${time}`;
  if (day(at) === day(now - 86_400_000)) return `Yesterday ${time}`;
  return `${new Date(at).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone })}, ${time}`;
}

export function historyPage(history: History, now: number, timeZone: string, csrf: string): string {
  const changes = history.changes.length
    ? `<div class="group">\n${history.changes.map((c) => rowHtml({ label: whenLabel(c.at, now, timeZone), state: c.text, ...(c.how ? { hint: c.how } : {}) })).join("\n")}\n</div>`
    : `<p class="group-intro">Nothing yet. When AssistAnt changes something for you, it shows up here.</p>`;
  return appPage(
    "History",
    "/history",
    csrf,
    `<header class="page-head"><h1>History</h1>
<p class="intro">What AssistAnt changed and how you said yes, newest first.</p></header>
<section class="group">
<h2>Requests</h2>
<div class="group">
${rowHtml({ label: "Today", state: `${history.requests.today} of ${history.requests.limit}`, hint: `At ${history.requests.limit} it stops answering until midnight.` })}
${rowHtml({ label: "Last 7 days", state: plural(history.requests.lastSevenDays, "request") })}
</div>
</section>
<section class="group">
<h2>Changes</h2>
${changes}
</section>`,
  );
}
