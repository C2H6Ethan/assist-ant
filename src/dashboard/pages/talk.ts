import { appPage, esc, postForm, type Chrome } from "../html.ts";
import { renderReply } from "../markdown.ts";
import { MAX_TALK_CHARS, type TalkMessage } from "../talk.ts";
import { pageHead } from "./layout.ts";

/** Without scripts the page asks for itself again while an answer is on its way. */
const REFRESH_SECONDS = 2;

const nextSteps = (m: TalkMessage): string =>
  m.steps ? `<p class="next">${m.steps.map((s) => `<a class="btn" href="${esc(s.path)}">${esc(s.label)}</a>`).join("")}</p>` : "";

export function talkPage(messages: readonly TalkMessage[], busy: boolean, chrome: Chrome, problem?: { text: string; typed: string }): string {
  const lines = messages.length
    ? `<ul class="transcript" aria-label="Conversation">${messages.map((m) => `<li${m.from === "you" ? ' class="mine"' : ""}><span class="who">${m.from === "you" ? "You" : "AssistAnt"}</span>${m.from === "you" ? `<span>${esc(m.text)}</span>` : `<div class="reply">${m.exact ? `<p>${esc(m.text)}</p>` : renderReply(m.text)}${nextSteps(m)}</div>`}</li>`).join("\n")}</ul>`
    : `<p class="group-intro">Ask something, or say what you want it to do. Try “what can you do?”.</p>`;
  const state = busy
    ? `<div class="talk-row"><span role="status">Thinking…</span>${postForm("/talk/stop", chrome.csrf, "", { label: "Stop", primary: false })}</div>`
    : "";
  // The box stays while it thinks, so what is being typed is never wiped. Without the script a reload would wipe it, so there it waits.
  const composer = postForm(
    "/talk",
    chrome.csrf,
    `<label class="vh" for="text">Your message</label><textarea id="text" name="text" rows="1" maxlength="${MAX_TALK_CHARS}" placeholder="Message AssistAnt"${problem ? ' aria-invalid="true"' : ""}>${esc(problem?.typed ?? "")}</textarea>`,
    { label: "Send" },
  );
  const fresh = messages.length ? postForm("/talk/new", chrome.csrf, "", { label: "New chat", primary: false }) : "";
  return appPage(
    "Talk",
    "/talk",
    chrome,
    `${pageHead("Talk", "Type to AssistAnt. It answers here, and what it has to tell you appears here too.")}
<div class="talk">
<div id="chat" data-busy="${busy}">
<div class="talk-new">${fresh}</div>
${lines}
${state}
</div>
<div class="composer">${problem ? `<p class="error-msg" role="alert">${esc(problem.text)}</p>` : ""}${composer}</div>
</div>
<script src="/talk.js" defer></script>`,
    busy ? REFRESH_SECONDS : undefined,
  );
}
