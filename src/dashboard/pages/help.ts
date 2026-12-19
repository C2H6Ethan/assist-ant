import { appPage, esc, type Chrome } from "../html.ts";
import { pageHead } from "./layout.ts";

const STEPS = [
  { say: "On the computer AssistAnt runs on, open local/config/config.json in its folder and add this line inside the outer brackets, with a comma after the entry before it:", code: `"web": { "browserUrl": "http://browser:8931/mcp" }` },
  { say: "Then start the extra containers. They use up to about 1 GB of memory.", code: "docker compose --profile web up -d --build --force-recreate" },
];

export function webSearchHelpPage(chrome: Chrome): string {
  return appPage(
    "Turn on web search",
    "/",
    chrome,
    `<a class="back" href="/">Home</a>
${pageHead("Turn on web search", "Looking things up online needs a browser that runs next to AssistAnt. It is off until you add it.")}
<ol class="steps">${STEPS.map((s) => `<li><p>${esc(s.say)}</p><p><code>${esc(s.code)}</code></p></li>`).join("\n")}</ol>
<p class="hint">After a few minutes Home shows Web search as On.</p>`,
  );
}
