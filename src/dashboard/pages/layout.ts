import { esc } from "../html.ts";

export interface Row {
  label: string;
  state: string;
  hint?: string;
  href?: string;
  /** Something is wrong or needs attention: shown first. */
  problem?: boolean;
  /** A small word before the state, such as "New". */
  badge?: string;
  /** Ready-made HTML for what can be done with this row. */
  action?: string;
}

export const rowHtml = (r: Row): string => {
  const inner = `<span class="k">${esc(r.label)}${r.badge ? ` <span class="badge">${esc(r.badge)}</span>` : ""}</span><span class="v"><span${r.problem ? ' class="s-warn"' : ""}>${esc(r.state)}</span>${r.hint ? `<span class="hint">${esc(r.hint)}</span>` : ""}</span>${r.action ? `<span class="a">${r.action}</span>` : ""}`;
  return r.href ? `<a class="row" href="${esc(r.href)}">${inner}</a>` : `<div class="row">${inner}</div>`;
};

export const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

/** The heading block of a page. */
export const pageHead = (title: string, intro: string): string => `<header class="page-head"><h1>${esc(title)}</h1>\n<p class="intro">${esc(intro)}</p></header>`;

/** A titled block of a page, with a line that explains it. */
export const section = (title: string, intro: string, inner: string): string => `<section class="group">\n<h2>${esc(title)}</h2>\n<p class="group-intro">${esc(intro)}</p>\n${inner}\n</section>`;

/** Rows one under the other. */
export const rowList = (rows: Row[]): string => `<div class="group">\n${rows.map(rowHtml).join("\n")}\n</div>`;

/** A short message at the top of a page: what just happened, or what went wrong. */
export const notice = (kind: "info" | "error", text: string, title?: string): string => {
  const attributes = kind === "error" ? `class="notice error" role="alert"` : `class="notice" role="status"`;
  return title === undefined ? `<p ${attributes}>${esc(text)}</p>` : `<div ${attributes}><p class="t">${esc(title)}</p><p>${esc(text)}</p></div>`;
};
