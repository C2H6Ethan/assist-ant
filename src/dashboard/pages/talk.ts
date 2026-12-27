import { appPage, esc, postForm, type Chrome } from "../html.ts";
import { renderReply } from "../markdown.ts";
import { MAX_TALK_CHARS, type TalkMessage } from "../talk.ts";
import { pageHead } from "./layout.ts";

/** Without scripts the page asks for itself again while an answer is on its way. */
const REFRESH_SECONDS = 2;

const nextSteps = (m: TalkMessage): string =>
  m.steps ? `<p class="next">${m.steps.map((s) => `<a class="btn" href="${esc(s.path)}">${esc(s.label)}</a>`).join("")}</p>` : "";

/** The microphone is on the page. `serverVoice`: answers are read by the voice container. `port`: the port the Dashboard is published on, for the help about secure addresses. */
export interface VoiceOptions {
  serverVoice: boolean;
  port: string;
}

export function talkPage(messages: readonly TalkMessage[], busy: boolean, chrome: Chrome, problem?: { text: string; typed: string }, voice?: VoiceOptions): string {
  const lines = messages.length
    ? `<ul class="transcript" aria-label="Conversation">${messages.map((m) => `<li${m.from === "you" ? ' class="mine"' : ""}${m.speak ? ` data-speak="${m.speak}" data-say="${esc(m.say ?? "")}"` : ""}><span class="who">${m.from === "you" ? "You" : "AssistAnt"}</span>${m.from === "you" ? `<span>${esc(m.text)}</span>` : `<div class="reply">${m.exact ? `<p>${esc(m.text)}</p>` : renderReply(m.text)}${nextSteps(m)}</div>`}</li>`).join("\n")}</ul>`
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
  // The controls stay hidden until the script has checked that this browser and address allow a microphone; the script shows the reason when they do not.
  const hold = voice
    ? `<section id="voice" class="voice" data-csrf="${esc(chrome.csrf)}"${voice.serverVoice ? ' data-tts="yes"' : ""} hidden>
<div id="voice-secure" class="notice" hidden>
<p class="t">The microphone needs a secure address</p>
<p>Browsers only allow the microphone on a secure address. You can still type.</p>
<p class="t">On the computer that runs AssistAnt, open</p>
<p class="steps-code"><code>http://localhost:${esc(voice.port)}/talk</code></p>
<p class="t">On a phone or another computer</p>
<ol class="steps">
<li><p>Run this once on the computer that runs AssistAnt. It needs Tailscale.</p><p><code>tailscale serve --bg ${esc(voice.port)}</code></p></li>
<li><p>Open the https:// address it shows, and bookmark it.</p></li>
<li><p>If the page says the address is not allowed, add its name to your settings. <a href="https://github.com/C2H6Ethan/assist-ant/blob/main/docs/install.md#3-open-it-from-your-other-devices" target="_blank" rel="noopener">Show me how</a></p></li>
</ol>
</div>
<div id="voice-controls">
<div class="talk-state" aria-live="polite"><span class="word" id="voice-word">Ready</span><span class="sub" id="voice-sub">Hold the button while you talk, then let go.</span></div>
<div class="talk-row"><button class="hold" type="button" id="hold">Hold to talk</button><button class="btn" type="button" id="voice-stop" hidden>Stop</button></div>
<label class="check"><input type="checkbox" id="voice-tap"> Tap once to start and again to stop</label>
<p class="error-msg" aria-live="polite" id="voice-problem" hidden></p>
<p id="voice-reload" hidden><a class="btn" href="/talk">Reload</a></p>
<p class="sub privacy">Your voice is turned into text on your own server, not in the browser or the cloud.</p>
</div>
</section>`
    : "";
  return appPage(
    "Talk",
    "/talk",
    chrome,
    `${pageHead("Talk", voice ? "Speak or type. It answers here, and what it has to tell you appears here too." : "Type to AssistAnt. It answers here, and what it has to tell you appears here too.")}
<div class="talk">
<div id="chat" data-busy="${busy}">
<div class="talk-new">${fresh}</div>
${lines}
${state}
</div>
${hold}
<div class="composer">${problem ? `<p class="error-msg" role="alert">${esc(problem.text)}</p>` : ""}${composer}</div>
</div>
<script src="/talk.js" defer></script>`,
    busy ? REFRESH_SECONDS : undefined,
  );
}
