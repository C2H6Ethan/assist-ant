import { appPage, esc, field, postForm, type Chrome } from "../html.ts";
import { renderReply } from "../markdown.ts";
import type { TalkMessage } from "../talk.ts";
import { notice, pageHead } from "./layout.ts";

/** While an answer is on its way the page asks for itself again, so no script is needed. */
const REFRESH_SECONDS = 2;

const nextSteps = (m: TalkMessage): string =>
  m.steps ? `<p class="next">${m.steps.map((s) => `<a class="btn" href="${esc(s.path)}">${esc(s.label)}</a>`).join("")}</p>` : "";

export function talkPage(messages: readonly TalkMessage[], busy: boolean, chrome: Chrome, problem?: { text: string; typed: string }): string {
  const lines = messages.length
    ? `<ul class="transcript" aria-label="Conversation">${messages.map((m) => `<li><span class="who">${m.from === "you" || m.exact ? "You" : "AssistAnt"}</span>${m.from === "you" ? `<span>${esc(m.text)}</span>` : `<div class="reply">${renderReply(m.text)}${nextSteps(m)}</div>`}</li>`).join("\n")}</ul>`
    : `<p class="group-intro">Ask something, or say what you want it to do. Try “what can you do?”.</p>`;
  const state = busy
    ? `<div class="talk-row">${notice("info", "Thinking…")}${postForm("/talk/stop", chrome.csrf, "", { label: "Stop", primary: false })}</div>`
    : "";
  return appPage(
    "Talk",
    "/talk",
    chrome,
    `${pageHead("Talk", "Type to AssistAnt. It answers here, and what it has to tell you appears here too.")}
<div class="talk" id="talk">
${lines}
${state}
${busy ? "" : postForm("/talk", chrome.csrf, field({ name: "text", label: "Your message", ...(problem ? { error: problem.text, value: problem.typed } : {}) }, "text"), { label: "Send" })}
</div>`,
    busy ? REFRESH_SECONDS : undefined,
  );
}
