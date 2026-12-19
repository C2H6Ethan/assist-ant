import { appPage, authPage, esc, field, postForm } from "./html.ts";

export type ClaudeKind = "subscription" | "api";
export type ClaudeStatus = { connected: false } | { connected: true; kind: ClaudeKind };

/** How a key of each kind starts. The page tells the owner, and the server checks it. */
export const KEY_START: Record<ClaudeKind, string> = { subscription: "sk-ant-oat01-", api: "sk-ant-api" };

export interface SetupValues {
  username?: string;
  usernameError?: string;
  passwordError?: string;
  repeatError?: string;
}

export const setupPage = (values: SetupValues = {}): string =>
  authPage(
    "Create your login",
    `<p class="kicker">Step 1 of 3</p>
<h1>Create your login</h1>
<p class="intro">You need it to open the AssistAnt Dashboard, where the assistant is set up. Only someone with this login can change the setup.</p>
${postForm(
  "/setup",
  undefined,
  [
    field({ name: "username", label: "Username", hint: "Any name, for example your first name.", autocomplete: "username", value: values.username ?? "", ...(values.usernameError ? { error: values.usernameError } : {}) }, "username"),
    field({ name: "password", label: "Password", hint: "At least 12 characters.", type: "password", autocomplete: "new-password", ...(values.passwordError ? { error: values.passwordError } : {}) }, "password"),
    field({ name: "password2", label: "Repeat password", type: "password", autocomplete: "new-password", ...(values.repeatError ? { error: values.repeatError } : {}) }, "password2"),
  ].join("\n"),
  { label: "Create login" },
)}
<p class="footnote">Keep the password somewhere safe. If you forget it, the person who installed AssistAnt can reset it (install guide, “Reset the password”).</p>`,
  );

export const loginPage = (username = "", error?: string): string =>
  authPage(
    "Log in",
    `<h1>Log in</h1>
<p class="intro">Log in to the AssistAnt Dashboard.</p>
${postForm(
  "/login",
  undefined,
  [
    field({ name: "username", label: "Username", autocomplete: "username", value: username }, "username"),
    field({ name: "password", label: "Password", type: "password", autocomplete: "current-password", ...(error ? { error } : {}) }, "password"),
  ].join("\n"),
  { label: "Log in" },
)}
<p class="footnote">Forgot your password? The person who installed AssistAnt can reset it (install guide, “Reset the password”).</p>`,
  );

const STATE: Record<ClaudeKind, string> = { subscription: "with your Claude subscription", api: "with a pay-per-use key" };

export function claudePage(status: ClaudeStatus, csrf: string, problem?: { kind: ClaudeKind; text: string }): string {
  const state = status.connected
    ? `<span>Key saved</span><span class="hint">AssistAnt will use Claude ${STATE[status.kind]}. If Claude does not accept it, AssistAnt tells you. To change it, paste a new key below.</span>`
    : `<span>Not connected</span><span class="hint">AssistAnt can't answer until Claude is connected.</span>`;
  const keyForm = (kind: ClaudeKind, label: string, hint: string, primary: boolean): string =>
    postForm(
      "/claude",
      csrf,
      `<input type="hidden" name="kind" value="${kind}">\n${field({ name: "key", label, hint, type: "password", ...(problem?.kind === kind ? { error: problem.text } : {}) }, `key-${kind}`)}`,
      { label: "Connect", primary },
    );
  return appPage(
    "Claude",
    "/claude",
    csrf,
    `<header class="page-head"><h1>Claude</h1>
<p class="intro">AssistAnt uses Claude to understand what you say and to answer. Connect your Claude account once.</p></header>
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
