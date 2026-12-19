import { notice, pageHead } from "./layout.ts";
import { appPage, esc, field, postForm, type Chrome } from "../html.ts";

export type ClaudeKind = "subscription" | "api";
export type ClaudeStatus = { connected: false } | { connected: true; kind: ClaudeKind; expiresSoon?: boolean };

/** How a key of each kind starts. The page tells the owner, and the server checks it. */
export const KEY_START: Record<ClaudeKind, string> = { subscription: "sk-ant-oat01-", api: "sk-ant-api" };

export const STATE: Record<ClaudeKind, string> = { subscription: "with your Claude subscription", api: "with a pay-per-use key" };

const RESULT: Record<string, string> = {
  accepted: "Claude accepted the key.",
  unchecked: "The key is saved, but AssistAnt could not check it just now. If Claude does not accept it, AssistAnt tells you.",
};

export function claudePage(status: ClaudeStatus, chrome: Chrome, problem?: { kind: ClaudeKind; text: string }, result?: string): string {
  const done = result && Object.hasOwn(RESULT, result) && status.connected ? notice("info", RESULT[result]!) : "";
  const state = status.connected
    ? `<span>Key saved</span><span class="hint">AssistAnt will use Claude ${STATE[status.kind]}. If Claude does not accept it, AssistAnt tells you. To change it, paste a new key below.</span>`
    : `<span>Not connected</span><span class="hint">AssistAnt can't answer until Claude is connected.</span>`;
  const keyForm = (kind: ClaudeKind, label: string, hint: string, primary: boolean): string =>
    postForm(
      "/claude",
      chrome.csrf,
      `<input type="hidden" name="kind" value="${kind}">\n${field({ name: "key", label, hint, type: "password", ...(problem?.kind === kind ? { error: problem.text } : {}) }, `key-${kind}`)}`,
      { label: "Connect", primary },
    );
  return appPage(
    "Claude",
    "/claude",
    chrome,
    `${pageHead("Claude", "AssistAnt uses Claude to understand what you say and to answer. Connect your Claude account once.")}
${done}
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
