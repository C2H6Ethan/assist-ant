import { abilitiesOf } from "../../connectors/abilities.ts";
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
  /** Which field the problem belongs to. */
  problem?: { field: SetupField; text: string };
}

const back = `<a class="back" href="/connectors/add">Add a connector</a>`;

/** Address and key of an app that is not on yet. The key is never filled in again. */
export function setupConnectorPage(entry: CatalogueEntry, values: SetupValues, chrome: Chrome): string {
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
${pageHead(`Set up ${entry.name}`, entry.manifest.auth.type === "none" ? "AssistAnt checks it before anything is turned on." : "AssistAnt checks both before anything is turned on.")}
${other}
${entry.draft ? draftWarning(entry, entry.draft.baseUrl) : ""}
${postForm("/connectors/setup", chrome.csrf, fields, { label: "Check and continue" })}
<p class="after"><a href="/connectors/add">Cancel</a></p>
${entry.draft ? deleteDraftForm(entry, chrome) : ""}`,
  );
}

/** After the check worked: what the app may do, and the button that asks for approval. */
export function turnOnPage(entry: CatalogueEntry, address: string, allowedAddresses: string[] | undefined, chrome: Chrome, failed: readonly { description: string; problem: string }[] = [], values: Record<string, string> = {}): string {
  const to = destinationWords(entry.manifest, values);
  const request = requestWords(entry.manifest, address, values);
  const abilities = abilitiesOf(entry.manifest);
  return appPage(
    `Turn on ${entry.name}`,
    "/connectors",
    chrome,
    `${back}
${pageHead(`Turn on ${entry.name}?`, `AssistAnt reached ${entry.name}${entry.manifest.auth.type === "none" ? "" : " and the key works"}. Once on, it can do these things:`)}
${failed.length ? `<p class="notice error" role="alert">These did not work when tried: ${esc(failed.map((f) => `${f.description} (${f.problem})`).join("; "))}. You can still turn it on, or ask AssistAnt to fix the connector first.</p>` : ""}
${rowList(abilities.map((a) => ({ label: a.text, state: a.how, ...(a.detail ? { hint: a.detail } : {}) })))}
${to ? `<p class="hint">Set to ${esc(to)}.</p>` : ""}
${request ? `<p class="hint">Messages are sent with ${esc(request)}.</p>` : ""}
<p class="hint">AssistAnt will use ${esc(entry.name)} at ${esc(address)}${allowedAddresses ? `, and only at ${esc(allowedAddresses.join(", "))}` : ""}. ${entry.manifest.auth.type === "none" ? "" : "The key you entered is saved and sent only there."} It is saved as off, so you can also turn it on later.</p>
<p class="hint">Turning it on needs your approval on the Needs your OK page. You can turn it off later on ${esc(entry.name)}’s page.</p>
${postForm("/connectors/turn-on", chrome.csrf, `<input type="hidden" name="app" value="${esc(entry.id)}">`, { label: `Turn on ${entry.name}` })}
<p class="after"><a href="/connectors/add">Cancel</a></p>`,
  );
}
