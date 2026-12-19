import type { CatalogueEntry } from "../../connectors/install-store.ts";
import { PHRASES } from "../../confirm/phrases.ts";
import { esc, postForm, type Chrome } from "../html.ts";
import { rowList } from "./layout.ts";

type Write = CatalogueEntry["manifest"]["writes"][number];

/** What a change sends: method, path, what the model fills in and what the draft fixed. */
const sends = (w: Write): string => {
  const given = Object.keys(w.params);
  const fixed = Object.entries({ ...w.fixed.query, ...w.fixed.body }).map(([key, value]) => `${key}=${JSON.stringify(value)}`);
  return [`${w.method} ${w.path}`, ...(given.length ? [`you give: ${given.join(", ")}`] : []), ...(fixed.length ? [`always: ${fixed.join(", ")}`] : [])].join(". ");
};

/** Every request a drafted connector can make, as code would send it. */
export function draftRequests(entry: CatalogueEntry): string {
  const reads = entry.manifest.reads.map((r) => ({ label: r.description, state: "Without asking.", hint: `${r.method} ${r.path}` }));
  const writes = entry.manifest.writes.map((w) => ({ label: w.description, state: w.sends !== undefined ? "Without asking, only to the destination you enter." : `Only after you say “${PHRASES[w.phraseKind ?? "generic"]}”.`, hint: sends(w) }));
  return rowList([...reads, ...writes]);
}

/** Shown above the address and key form of a draft. */
export function draftWarning(entry: CatalogueEntry, draftedFor: string): string {
  return `<p class="notice info">AssistAnt wrote this connector from what it knows. It can be wrong. Check the address before you enter a key.</p>
<p class="hint">Drafted for ${esc(draftedFor)}. Everything it can do is listed below. Anything that changes something asks you first, every time. Sending you a message is the one exception.</p>
${draftRequests(entry)}`;
}

export const deleteDraftForm = (entry: CatalogueEntry, chrome: Chrome): string =>
  postForm("/connectors/delete-draft", chrome.csrf, `<input type="hidden" name="app" value="${esc(entry.id)}">`, { label: "Delete draft", primary: false });

