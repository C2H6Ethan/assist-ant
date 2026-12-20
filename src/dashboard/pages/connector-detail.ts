import { abilitiesHtml } from "./abilities.ts";
import type { CheckResult } from "../../connectors/check.ts";
import type { CatalogueEntry, InstallRow } from "../../connectors/install-store.ts";
import { appPage, esc, field, postForm, type Chrome } from "../html.ts";
import { notice, pageHead, rowList, section, type Row } from "./layout.ts";

const RESULT_TEXT: Record<string, string> = { key_saved: "Key saved. The app is working again.", on: "It is on. Ask AssistAnt to use it.", off: "It is off.", address_changed: "Address changed." };
const link = (path: string, entry: CatalogueEntry): string => `${path}?app=${encodeURIComponent(entry.id)}`;
const back = (entry: CatalogueEntry): string => `<a class="back" href="/connectors/detail?app=${encodeURIComponent(entry.id)}">${esc(entry.name)}</a>`;
const hidden = (entry: CatalogueEntry): string => `<input type="hidden" name="app" value="${esc(entry.id)}">`;

function statusRow(row: InstallRow, status: CheckResult | undefined, name: string, helper?: { command: string }): Row {
  if (!row.enabled) return { label: "Status", state: "Off", hint: "Not in use. What you entered stays saved." };
  if (!status) return { label: "Status", state: "On" };
  if (status.ok) return { label: "Status", state: "On", hint: "Working. Checked just now." };
  // A helper has no key or address the owner could change: only running its command again helps.
  if (helper) return { label: "Status", state: `Can’t use ${name}`, hint: `The ${name} helper does not answer or refused AssistAnt. Run its command again: ${helper.command}`, problem: true };
  switch (status.reason) {
    case "key_refused":
      return { label: "Status", state: "Key refused", hint: `${name} stopped accepting the saved key, usually because it was changed in ${name}. Until you enter the new one, AssistAnt can’t use ${name}.`, problem: true };
    case "address_not_allowed":
      return { label: "Status", state: "Address not allowed", hint: "The address now leads somewhere AssistAnt may not use. Change the address.", problem: true };
    case "not_this_app":
      return { label: "Status", state: `Not ${name}`, hint: `Something answers at this address, but it does not look like ${name}.`, problem: true };
    default:
      return { label: "Status", state: `Can’t reach ${name}`, hint: `Check that ${name} is running. If its address changed, change it below.`, problem: true };
  }
}

/** An app that is off turns on with what is saved: the check runs again, then the owner sees what it may do. */
function offActions(entry: CatalogueEntry, row: InstallRow, csrf: string): string {
  const kept = [["app", entry.id], ["address", row.baseUrl], ...Object.entries(row.values ?? {}).map(([name, value]) => [`v_${name}`, value])];
  const fields = kept.map(([name, value]) => `<input type="hidden" name="${esc(name!)}" value="${esc(value!)}">`).join("");
  const turnOn = postForm("/connectors/setup", csrf, fields, { label: "Turn on" });
  return entry.manifest.helper ? turnOn : `${turnOn}\n<a class="btn" href="${esc(link("/connectors/setup", entry))}">Change address${entry.manifest.auth.type === "none" ? "" : " or key"}</a>`;
}

export function connectorDetailPage(entry: CatalogueEntry, row: InstallRow, status: CheckResult | undefined, keySaved: boolean, result: string | undefined, chrome: Chrome, notes?: string): string {
  const done = result && Object.hasOwn(RESULT_TEXT, result) ? notice("info", RESULT_TEXT[result]!) : "";
  const rows: Row[] = [
    statusRow(row, status, entry.name, entry.manifest.helper),
    { label: "Source", state: entry.draft ? "Written by AssistAnt" : "From the project" },
    ...(entry.manifest.helper ? [] : [{ label: "Address", state: row.baseUrl, ...(row.fixed ? { hint: "Set in the config file." } : {}) } as Row]),
    ...(entry.manifest.auth.type === "none" || entry.manifest.helper ? [] : [{ label: "Key", state: keySaved ? "Saved" : "Not saved", ...(keySaved ? {} : { problem: true }) } as Row]),
  ];
  const actions = row.fixed
    ? ""
    : `<div class="decide">
${
  row.enabled
    ? `<a class="btn" href="${esc(link("/connectors/turn-off", entry))}">Turn off</a>
${entry.manifest.helper ? "" : `<a class="btn" href="${esc(link("/connectors/address", entry))}">Change address</a>`}
${entry.manifest.auth.type === "none" || entry.manifest.helper ? "" : `<a class="btn" href="${esc(link("/connectors/key", entry))}">${keySaved ? "Replace key" : "Enter key"}</a>`}`
    : offActions(entry, row, chrome.csrf)
}
<a class="btn btn-danger" href="${esc(link("/connectors/remove", entry))}">Remove</a>
</div>`;
  return appPage(
    entry.name,
    "/connectors",
    chrome,
    `<a class="back" href="/connectors">Connectors</a>
${pageHead(entry.name, entry.summary)}
${done}
${rowList(rows)}
${actions}
${section("What it can do", "", abilitiesHtml(entry))}
${notes ? section("Notes", "How to call this service: learned when it was set up and from later use. AssistAnt reads this before using it.", `<details><summary>Show notes</summary><p class="notes">${esc(notes)}</p></details>${postForm("/connectors/delete-notes", chrome.csrf, `<input type="hidden" name="app" value="${esc(entry.id)}">`, { label: "Delete notes", danger: true })}`) : ""}`,
  );
}

export function turnOffPage(entry: CatalogueEntry, chrome: Chrome): string {
  return appPage(
    `Turn off ${entry.name}`,
    "/connectors",
    chrome,
    `${back(entry)}
${pageHead(`Turn off ${entry.name}?`, `AssistAnt stops using ${entry.name}. ${entry.manifest.auth.type === "none" ? "The address stays" : "The address and key stay"} saved, so you can turn it on again later.`)}
${postForm("/connectors/turn-off", chrome.csrf, hidden(entry), { label: `Turn off ${entry.name}` })}
<p class="after"><a href="/connectors/detail?app=${encodeURIComponent(entry.id)}">Cancel</a></p>`,
  );
}

export function removePage(entry: CatalogueEntry, chrome: Chrome): string {
  return appPage(
    `Remove ${entry.name}`,
    "/connectors",
    chrome,
    `${back(entry)}
${pageHead(`Remove ${entry.name}?`, `AssistAnt deletes the saved ${entry.manifest.auth.type === "none" ? "address" : "address and key"}. Your data in ${entry.name} stays as it is. To use it again, add it again.`)}
${postForm("/connectors/remove", chrome.csrf, hidden(entry), { label: `Remove ${entry.name}`, danger: true })}
<p class="after"><a href="/connectors/detail?app=${encodeURIComponent(entry.id)}">Cancel</a></p>`,
  );
}

export function keyPage(entry: CatalogueEntry, problem: string | undefined, chrome: Chrome): string {
  return appPage(
    `${entry.name} key`,
    "/connectors",
    chrome,
    `${back(entry)}
${pageHead(`${entry.name} key`, `AssistAnt uses the key to talk to ${entry.name}. It is saved only on the computer AssistAnt runs on and is never shown again.`)}
${postForm("/connectors/key", chrome.csrf, `${hidden(entry)}\n${field({ name: "key", label: "New key", hint: entry.keyHelp, type: "password", ...(problem ? { error: problem } : {}) }, "key")}`, { label: "Save" })}
<p class="after"><a href="/connectors/detail?app=${encodeURIComponent(entry.id)}">Cancel</a></p>`,
  );
}

export function addressPage(entry: CatalogueEntry, current: string, problem: string | undefined, chrome: Chrome): string {
  return appPage(
    `${entry.name} address`,
    "/connectors",
    chrome,
    `${back(entry)}
${pageHead(`${entry.name} address`, "Next you see the old and new address side by side before anything changes.")}
${postForm("/connectors/address", chrome.csrf, `${hidden(entry)}\n${field({ name: "address", label: "Address", hint: `For example ${entry.exampleAddress}`, value: current, ...(problem ? { error: problem } : {}) }, "address")}`, { label: "Check and continue" })}
<p class="after"><a href="/connectors/detail?app=${encodeURIComponent(entry.id)}">Cancel</a></p>`,
  );
}

/** The last look before the saved key goes somewhere new: a mistyped address would receive it. */
export function addressConfirmPage(entry: CatalogueEntry, from: string, to: string, chrome: Chrome): string {
  const fields = `${hidden(entry)}<input type="hidden" name="address" value="${esc(to)}"><input type="hidden" name="sure" value="yes">`;
  return appPage(
    `${entry.name} address`,
    "/connectors",
    chrome,
    `${back(entry)}
${pageHead("Use this address?", entry.manifest.auth.type === "none" ? "Check it is right." : "Your saved key will be sent to it, so check it is right.")}
${rowList([{ label: "Now", state: from }, { label: "New", state: to }])}
${postForm("/connectors/address", chrome.csrf, fields, { label: "Use this address" })}
<p class="after"><a href="/connectors/detail?app=${encodeURIComponent(entry.id)}">Cancel</a></p>`,
  );
}
