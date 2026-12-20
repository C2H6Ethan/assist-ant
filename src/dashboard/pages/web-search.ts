import type { Overview } from "../overview.ts";
import { appPage, postForm, type Chrome } from "../html.ts";
import { pageHead, rowList, type Row } from "./layout.ts";

export function webSearchPage(web: Overview["web"], chrome: Chrome): string {
  const state: Row = !web.configured
    ? { label: "Status", state: "Not available", hint: "The browser for looking things up comes with the Docker install of AssistAnt." }
    : !web.on
      ? { label: "Status", state: "Off" }
      : web.enabled
        ? { label: "Status", state: "On", hint: "The browser passed its safety test." }
        : { label: "Status", state: "Not working", hint: `${web.problems.join(" ") || "The browser did not answer."} It is tested again every few hours; turning it off and on tests it now.`, problem: true };
  const toggle = web.configured
    ? postForm("/web-search", chrome.csrf, `<input type="hidden" name="on" value="${web.on ? "no" : "yes"}">`, { label: web.on ? "Turn off web search" : "Turn on web search", primary: !web.on })
    : "";
  return appPage(
    "Web search",
    "/",
    chrome,
    `<a class="back" href="/">Home</a>
${pageHead("Web search", "AssistAnt looks things up online with a browser of its own. That browser can only look: it can't log in, buy or send anything, and it can't reach your home network.")}
${rowList([state])}
${toggle}`,
  );
}
