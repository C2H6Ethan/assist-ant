import { abilitiesHtml } from "./abilities.ts";
import { destinationWords, requestWords } from "../../connectors/manifest.ts";
import type { SetupField } from "../../connectors/setup.ts";
import type { CatalogueEntry } from "../../connectors/install-store.ts";
import { appPage, esc, field, postForm, type Chrome } from "../html.ts";
import { deleteDraftForm, draftWarning } from "./connector-draft.ts";
import { pageHead, rowList } from "./layout.ts";

export interface SetupValues {
  address?: string;
  /** What was typed for the asked values. */
  asked?: Record<string, string>;
  /** A key is saved for this app, so the field may stay empty. */
  keySaved?: boolean;
  /** For a connector with a helper: whether it is installed. */
  helper?: "ready" | "missing";
  /** Which field the problem belongs to. */
  problem?: { field: SetupField; text: string };
}

const back = `<a class="back" href="/connectors/add">Add a connector</a>`;

/** Address and key of an app that is not on yet. The key is never filled in again. */
export function setupConnectorPage(entry: CatalogueEntry, values: SetupValues, chrome: Chrome): string {
  if (entry.manifest.helper) return helperPage(entry, entry.manifest.helper, values, chrome);
  const needsKey = entry.manifest.auth.type !== "none";
  const fields = [
    field({ name: "address", label: "Address", hint: entry.draft ? "AssistAnt filled this in. Check it, and change it if it is wrong." : `What you type in the browser to open ${entry.name}, for example ${entry.exampleAddress}`, value: values.address ?? entry.draft?.baseUrl ?? "", ...(values.problem?.field === "address" ? { error: values.problem.text } : {}) }, "address"),
    needsKey ? field({ name: "key", label: "Key", hint: values.keySaved ? "A key is saved. Leave this empty to keep it, if the address stays the same." : entry.keyHelp, type: "password", ...(values.problem?.field === "key" ? { error: values.problem.text } : {}) }, "key") : "",
    ...(entry.manifest.asked ?? []).map((a) =>
      field({ name: `v_${a.name}`, label: a.label, hint: a.help, value: values.asked?.[a.name] ?? "", ...(values.problem?.field === `v_${a.name}` ? { error: values.problem.text } : {}) }, `v_${a.name}`),
    ),
    `<input type="hidden" name="app" value="${esc(entry.id)}">`,
  ].join("\n");
  const other = values.problem?.field === "app" ? `<p class="notice error" role="alert">${esc(values.problem.text)}</p>` : "";
  return appPage(
    `Set up ${entry.name}`,
    "/connectors",
    chrome,
    `${back}
${pageHead(`Set up ${entry.name}`, entry.manifest.auth.type === "none" ? "AssistAnt tests it before anything is turned on." : "AssistAnt tests these before anything is turned on.")}
${other}
${entry.draft ? draftWarning : ""}
${postForm("/connectors/setup", chrome.csrf, fields, { label: "Check and continue" })}
<p class="after"><a href="/connectors/add">Cancel</a></p>
${entry.draft ? deleteDraftForm(entry, chrome) : ""}`,
  );
}

/** Nothing to type: either the helper is there and one press tests it, or this says how to add it. */
function helperPage(entry: CatalogueEntry, helper: NonNullable<CatalogueEntry["manifest"]["helper"]>, values: SetupValues, chrome: Chrome): string {
  const ready = values.helper === "ready";
  const problem = values.problem ? `<p class="notice error" role="alert">${esc(values.problem.text)}</p>` : "";
  const body = ready
    ? postForm("/connectors/setup", chrome.csrf, `<input type="hidden" name="app" value="${esc(entry.id)}">`, { label: "Check and continue" })
    : `<h2>Add the helper</h2>
<ol class="steps">
<li><p>Open a terminal on the computer that runs AssistAnt, in the AssistAnt folder. On a NAS this is usually done over SSH.</p></li>
<li><p>Run this, with the folder that holds your app folders:</p><p><code>${esc(helper.command)}</code></p></li>
<li><p>Reload this page.</p></li>
</ol>`;
  return appPage(
    `Set up ${entry.name}`,
    "/connectors",
    chrome,
    `${back}
${pageHead(`Set up ${entry.name}`, ready ? "The helper is installed. There is nothing to type." : helper.explain)}
${problem}
${body}
<p class="after"><a href="/connectors/add">Cancel</a></p>`,
  );
}

/** After the check worked: what the app may do, and the button that asks for approval. */
export function turnOnPage(entry: CatalogueEntry, address: string, allowedAddresses: string[] | undefined, chrome: Chrome, failed: readonly { description: string; problem: string }[] = [], values: Record<string, string> = {}): string {
  const to = destinationWords(entry.manifest, values);
  const request = requestWords(entry.manifest, address, values);
  return appPage(
    `Turn on ${entry.name}`,
    "/connectors",
    chrome,
    `${back}
${pageHead(`Turn on ${entry.name}?`, `Test passed. Turned on, AssistAnt can use ${entry.name} like this.`)}
${failed.length ? `<p class="notice error" role="alert">These did not work when tried: ${esc(failed.map((f) => `${f.description} (${f.problem})`).join("; "))}. You can still turn it on, or ask AssistAnt to fix the connector first.</p>` : ""}
${abilitiesHtml(entry)}
${rowList([
  ...(to ? [{ label: "Messages go to", state: to, ...(request ? { hint: request } : {}) }] : request ? [{ label: "Messages are sent with", state: request }] : []),
  ...(entry.manifest.helper ? [] : [{ label: "Address", state: address, ...(allowedAddresses ? { hint: `Only at ${allowedAddresses.join(", ")}.` } : {}) }]),
  ...(entry.manifest.auth.type === "none" || entry.manifest.helper ? [] : [{ label: "Key", state: "Sent only to this address" }]),
])}
${postForm("/connectors/turn-on", chrome.csrf, `<input type="hidden" name="app" value="${esc(entry.id)}">`, { label: `Turn on ${entry.name}` })}
<p class="after"><a href="/connectors">Not now</a></p>`,
  );
}
