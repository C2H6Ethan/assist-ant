import { abilitiesOf } from "../../connectors/abilities.ts";
import type { CatalogueEntry } from "../../connectors/install-store.ts";
import { appPage, esc, field, postForm, type Chrome } from "../html.ts";
import { pageHead, rowList } from "./layout.ts";

export interface SetupValues {
  address?: string;
  /** Which field the problem belongs to. */
  problem?: { field: "address" | "key" | "app"; text: string };
}

const back = `<a class="back" href="/connectors/add">Add a connector</a>`;

/** Address and key of an app that is not on yet. The key is never filled in again. */
export function setupConnectorPage(entry: CatalogueEntry, values: SetupValues, chrome: Chrome): string {
  const needsKey = entry.manifest.auth.type !== "none";
  const fields = [
    field({ name: "address", label: "Address", hint: `What you type in the browser to open ${entry.name}, for example ${entry.exampleAddress}`, value: values.address ?? "", ...(values.problem?.field === "address" ? { error: values.problem.text } : {}) }, "address"),
    needsKey ? field({ name: "key", label: "Key", hint: entry.keyHelp, type: "password", ...(values.problem?.field === "key" ? { error: values.problem.text } : {}) }, "key") : "",
    `<input type="hidden" name="app" value="${esc(entry.id)}">`,
  ].join("\n");
  const other = values.problem?.field === "app" ? `<p class="notice error" role="alert">${esc(values.problem.text)}</p>` : "";
  return appPage(
    `Set up ${entry.name}`,
    "/connectors",
    chrome,
    `${back}
${pageHead(`Set up ${entry.name}`, "AssistAnt checks both before anything is turned on.")}
${other}
${postForm("/connectors/setup", chrome.csrf, fields, { label: "Check and continue" })}
<p class="after"><a href="/connectors/add">Cancel</a></p>`,
  );
}

/** After the check worked: what the app may do, and the button that asks for approval. */
export function turnOnPage(entry: CatalogueEntry, address: string, allowedAddresses: string[] | undefined, chrome: Chrome): string {
  const abilities = abilitiesOf(entry.manifest);
  return appPage(
    `Turn on ${entry.name}`,
    "/connectors",
    chrome,
    `${back}
${pageHead(`Turn on ${entry.name}?`, `AssistAnt reached ${entry.name}${entry.manifest.auth.type === "none" ? "" : " and the key works"}. Once on, it can do these things:`)}
${rowList(abilities.map((a) => ({ label: a.text, state: a.how, ...(a.detail ? { hint: a.detail } : {}) })))}
${allowedAddresses ? `<p class="hint">AssistAnt will only talk to ${esc(allowedAddresses.join(", "))} for ${esc(entry.name)}.</p>` : ""}
<p class="hint">Turning it on needs your approval on the Needs your OK page. You can turn it off later on ${esc(entry.name)}’s page.</p>
${postForm("/connectors/turn-on", chrome.csrf, `<input type="hidden" name="app" value="${esc(entry.id)}"><input type="hidden" name="address" value="${esc(address)}">`, { label: `Turn on ${entry.name}` })}
<p class="after"><a href="/connectors/add">Cancel</a></p>`,
  );
}
