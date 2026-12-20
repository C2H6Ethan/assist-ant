/** Escapes text for HTML. Every piece of text that is not written by us goes through this. */
export const esc = (text: string): string =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

/** What every page of the Dashboard needs to draw its frame: the form token, and how many things wait for the owner. */
export interface Chrome {
  csrf: string;
  waiting: number;
}

export interface NavItem {
  href: string;
  label: string;
}

/** The pages that exist. A page is added here when it is built, so the menu never leads nowhere. */
export const NAV: NavItem[][] = [
  [{ href: "/", label: "Home" }, { href: "/talk", label: "Talk" }],
  [
    { href: "/claude", label: "Claude" },
    { href: "/connectors", label: "Connectors" },
  ],
  [
    { href: "/needs-your-ok", label: "Needs your OK" },
    { href: "/what-it-knows", label: "What it knows" },
    { href: "/history", label: "History" },
  ],
  [
    { href: "/backup", label: "Backup" },
    { href: "/account", label: "Password" },
  ],
];

/** A form that posts to `action`. Every form of a logged-in page carries the form token, so it cannot be forgotten. */
export function postForm(action: string, csrf: string | undefined, inner: string, submit: { label: string; primary?: boolean; danger?: boolean; describe?: string }): string {
  const token = csrf === undefined ? "" : `<input type="hidden" name="csrf" value="${esc(csrf)}">`;
  return `<form class="form" method="post" action="${esc(action)}">${token}\n${inner}\n<div class="actions"><button class="btn${submit.danger ? " btn-danger" : submit.primary === false ? "" : " btn-primary"}" type="submit"${submit.describe ? ` aria-label="${esc(submit.describe)}"` : ""}>${esc(submit.label)}</button></div>\n</form>`;
}

const shell = (title: string, body: string, refreshSeconds?: number): string => `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">${refreshSeconds === undefined ? "" : `\n<noscript><meta http-equiv="refresh" content="${refreshSeconds}"></noscript>`}
<title>${esc(title)} · AssistAnt</title>
<link rel="stylesheet" href="/style.css">
<link rel="icon" href="/icon.svg" type="image/svg+xml">
</head>
<body>
${body}
</body>
</html>
`;

/** The ant next to the name, drawn in the accent colour. The tab icon is the same drawing in `icon.svg`. */
const MARK = `<svg class="ant" aria-hidden="true" viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><g fill="currentColor" stroke="none"><circle cx="16" cy="9.5" r="3.6"/><ellipse cx="16" cy="16" rx="2.6" ry="3"/><ellipse cx="16" cy="24" rx="4.6" ry="5.4"/></g><path d="M14 6.6 11.5 3H9M18 6.6 20.5 3H23M13.8 14.5 9 12 6.5 8.5M18.2 14.5 23 12l2.5-3.5M13.6 16.5H8L4.5 18M18.4 16.5H24l3.5 1.5M13.8 18 10 21.5 8.5 27M18.2 18 22 21.5l1.5 5.5"/></svg>`;

/** A page for someone who is not logged in: no menu, one centred column. */
export const authPage = (title: string, inner: string): string => shell(title, `<main class="auth">\n<span class="brand">${MARK}AssistAnt</span>\n${inner}\n</main>`);

/** A page inside the Dashboard, with the menu. */
export function appPage(title: string, current: string, chrome: Chrome, inner: string, refreshSeconds?: number): string {
  const groups = NAV.map((group) =>
    group
      .map((item) => {
        const count = item.href === "/needs-your-ok" && chrome.waiting > 0 ? `<span class="n" aria-label="${chrome.waiting} waiting">${chrome.waiting}</span>` : "";
        return `<li><a href="${esc(item.href)}"${item.href === current ? ' aria-current="page"' : ""}><span>${esc(item.label)}</span>${count}</a></li>`;
      })
      .join("\n"),
  ).join('\n<li class="nav-sep" role="separator"></li>\n');
  return shell(
    title,
    `<div class="app">
<input type="checkbox" id="menu" class="menu-toggle" aria-label="Menu">
<header class="topbar"><a class="brand" href="/">${MARK}AssistAnt</a><label for="menu" class="menu-btn"><span class="when-shut">Menu</span><span class="when-open">Close</span></label></header>
<nav class="side" aria-label="Dashboard">
<a class="brand" href="/">${MARK}AssistAnt</a>
<ul class="nav">
${groups}
<li class="nav-sep" role="separator"></li>
<li><form method="post" action="/logout"><input type="hidden" name="csrf" value="${esc(chrome.csrf)}"><button class="link-btn" type="submit">Log out</button></form></li>
</ul>
</nav>
<main class="main" id="main"><div class="page">
${inner}
</div></main>
</div>`,
    refreshSeconds,
  );
}

export interface Field {
  maxLength?: number;
  name: string;
  label: string;
  hint?: string;
  type?: "text" | "password";
  autocomplete?: string;
  /** Kept when the page is shown again after a mistake. Never used for passwords or keys. */
  value?: string;
  error?: string;
}

export function field(f: Field, id: string): string {
  const describe = [f.hint ? `${id}h` : "", f.error ? `${id}e` : ""].filter(Boolean).join(" ");
  return `<div class="field${f.error ? " has-error" : ""}"><label for="${id}">${esc(f.label)}</label>${f.hint ? `<p class="hint" id="${id}h">${esc(f.hint)}</p>` : ""}${
    f.error ? `<p class="error-msg" id="${id}e">${esc(f.error)}</p>` : ""
  }<input id="${id}" name="${esc(f.name)}" type="${f.type ?? "text"}" autocomplete="${esc(f.autocomplete ?? "off")}"${f.maxLength ? ` maxlength="${f.maxLength}"` : ""}${f.value !== undefined ? ` value="${esc(f.value)}"` : ""}${
    f.error ? ' aria-invalid="true"' : ""
  }${describe ? ` aria-describedby="${describe}"` : ""}></div>`;
}
