import type { CatalogueEntry } from "../../connectors/install-store.ts";
import { appPage, esc, postForm, type Chrome } from "../html.ts";
import { pageHead, rowList } from "./layout.ts";

type Draft = NonNullable<CatalogueEntry["draft"]>;

/** Every request a drafted connector could make, as code would send it, and which of them are allowed. */
export function draftRequests(entry: CatalogueEntry, draft: Draft): string {
  const reads = draft.all.reads.map((r) => ({ label: r.description, state: "Without asking.", hint: `${r.method} ${r.path}` }));
  const writes = draft.all.writes.map((w) => {
    const allowed = draft.allowedWrites.includes(w.id);
    return { label: w.description, state: allowed ? "Allowed, after your set phrase." : "Off.", hint: `${w.method} ${w.path}` };
  });
  return rowList([...reads, ...writes]);
}

/** Shown above the address and key form of a draft. */
export function draftWarning(entry: CatalogueEntry, draft: Draft): string {
  return `<p class="notice info">AssistAnt wrote this connector from what it knows. It can be wrong. Check the address before you enter a key.</p>
<p class="hint">Drafted for ${esc(draft.baseUrl)}. At first it only looks things up; you can allow changes later, one at a time.</p>
${draftRequests(entry, draft)}`;
}

export const deleteDraftForm = (entry: CatalogueEntry, chrome: Chrome): string =>
  postForm("/connectors/delete-draft", chrome.csrf, `<input type="hidden" name="app" value="${esc(entry.id)}">`, { label: "Delete draft", primary: false });

/** The links under a drafted connector's page: one per change that is still off. */
export const allowLinks = (entry: CatalogueEntry, draft: Draft): string =>
  draft.all.writes
    .filter((w) => !draft.allowedWrites.includes(w.id))
    .map((w) => `<p class="after"><a href="/connectors/allow?app=${encodeURIComponent(entry.id)}&amp;write=${encodeURIComponent(w.id)}">Allow “${esc(w.description)}”</a></p>`)
    .join("\n");

export function allowPage(entry: CatalogueEntry, write: { id: string; description: string; method: string; path: string }, baseUrl: string, chrome: Chrome): string {
  return appPage(
    `Allow a change`,
    "/connectors",
    chrome,
    `<a class="back" href="/connectors/detail?app=${encodeURIComponent(entry.id)}">${esc(entry.name)}</a>
${pageHead(`Allow “${write.description}”?`, "Every time, AssistAnt says what it will send and waits for your set phrase.")}
${rowList([{ label: "Sends", state: `${write.method} ${baseUrl.replace(/\/$/, "")}${write.path}` }])}
${postForm("/connectors/allow", chrome.csrf, `<input type="hidden" name="app" value="${esc(entry.id)}"><input type="hidden" name="write" value="${esc(write.id)}">`, { label: "Allow it" })}
<p class="after"><a href="/connectors/detail?app=${encodeURIComponent(entry.id)}">Cancel</a></p>`,
  );
}
