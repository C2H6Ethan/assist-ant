import type { CatalogueEntry } from "../../connectors/install-store.ts";
import { esc, postForm, type Chrome } from "../html.ts";

/** Shown above the form of a draft. What it may do comes on the next page, where it is turned on. */
export const draftWarning = `<p class="notice info">AssistAnt wrote this connector itself, so it can be wrong. You see what it may do before you turn it on.</p>`;

export const deleteDraftForm = (entry: CatalogueEntry, chrome: Chrome): string =>
  postForm("/connectors/delete-draft", chrome.csrf, `<input type="hidden" name="app" value="${esc(entry.id)}">`, { label: "Delete draft", primary: false });

