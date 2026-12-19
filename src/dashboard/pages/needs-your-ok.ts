import { appPage, esc, postForm, type Chrome } from "../html.ts";
import type { Waiting } from "../overview.ts";
import { notice, pageHead, rowList, section } from "./layout.ts";

/** What the owner is told after pressing a button, by the short word in the address. Fixed text only. */
export const RESULT_TEXT: Record<string, string> = {
  approved: "Done. See History for what happened.",
  denied: "Cancelled. Nothing was changed.",
  failed: "That did not work. It may be partly done; check History and try again if needed.",
  gone: "That request ran out of time or was already answered, so nothing was changed. Ask AssistAnt again if you still want it.",
};

const minutes = (ms: number): number => Math.max(0, Math.round(ms / 60_000));
const where = (w: Waiting): string => (w.where === "voice" ? (w.room ? `You asked in the ${w.room}` : "You asked by voice") : w.where === "dashboard" ? "You asked on this page" : "You asked by typing");

export interface NeedsYourOkView {
  waiting: Waiting | undefined;
  result: string | undefined;
  /** The connector that was just turned on. */
  turnedOn: string | undefined;
  strictMode: boolean;
  /** Set when turning strict mode off could not be asked for. */
  strictProblem: string | undefined;
}

/** How changes get confirmed. */
const strictSection = ({ strictMode, strictProblem }: NeedsYourOkView, csrf: string): string =>
  section(
    "Strict mode",
    "Normally you confirm changes by voice or in chat. With strict mode on, a change that asks for a phrase is confirmed with a click on this page instead, so a guest or the TV cannot confirm it.",
    `${strictProblem ? notice("error", strictProblem) : ""}${rowList([{ label: "Strict mode", state: strictMode ? "On" : "Off", hint: strictMode ? "Turning it off needs your approval here." : "Turning it on takes effect at once." }])}
${strictMode ? postForm("/needs-your-ok/strict-off", csrf, "", { label: "Turn strict mode off", primary: false }) : postForm("/needs-your-ok/strict-on", csrf, "", { label: "Turn strict mode on", primary: false })}`,
  );

export function needsYourOkPage(view: NeedsYourOkView, now: number, chrome: Chrome): string {
  const { waiting, result, turnedOn } = view;
  const word = result && Object.hasOwn(RESULT_TEXT, result) ? RESULT_TEXT[result]! : undefined;
  const text = result === "approved" && turnedOn ? `${turnedOn} is on. Try it: ask AssistAnt what it can do with ${turnedOn}.` : word;
  const done = text ? notice("info", text) : "";
  const body = waiting
    ? `<div class="waiting"><p class="what">${esc(waiting.summary.charAt(0).toUpperCase() + waiting.summary.slice(1))}</p><p class="hint">${esc(where(waiting))} ${minutes(now - waiting.askedAt)} min ago. If you do nothing, it is cancelled in ${minutes(waiting.expiresAt - now)} min.</p>${
        waiting.note ? `<p class="hint">The assistant says, and it may be wrong: ${esc(waiting.note)}</p>` : ""
      }</div>
<div class="decide">
${postForm("/needs-your-ok/approve", chrome.csrf, `<input type="hidden" name="id" value="${esc(waiting.id)}">`, { label: "Approve" })}
${postForm("/needs-your-ok/deny", chrome.csrf, `<input type="hidden" name="id" value="${esc(waiting.id)}">`, { label: "Don't do it", primary: false })}
</div>`
    : `<p class="group-intro">Nothing needs your OK.</p>`;
  return appPage(
    "Needs your OK",
    "/needs-your-ok",
    chrome,
    `${pageHead("Needs your OK", "What AssistAnt asks to do and may not do on your voice alone, because a guest or the TV could say “yes”.")}
${done}
${section("Waiting", waiting ? "This change is waiting for you." : "", body)}
<p><a href="/history">See everything AssistAnt did in History</a></p>
<div class="settings-apart">${strictSection(view, chrome.csrf)}</div>`,
  );
}
