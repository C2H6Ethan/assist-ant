import { appPage, type Chrome } from "../html.ts";
import type { Overview } from "../overview.ts";
import { pageHead, plural, rowHtml } from "./layout.ts";

export function connectorsPage(overview: Overview, chrome: Chrome): string {
  const list = overview.connectors.length
    ? `<div class="group">\n${overview.connectors
        .map((c) =>
          rowHtml({ label: c.title, state: "Installed", hint: `${plural(c.reads, "thing")} it can look up, ${plural(c.changes, "change")} that need your OK. Not checked live yet.` }),
        )
        .join("\n")}\n</div>`
    : `<div class="group"><div class="row"><span class="k">No connectors yet</span><span class="v"><span class="hint">A connector lets AssistAnt use an app you run, for example Sonarr to add shows. Adding one from the Dashboard comes soon.</span></span></div></div>`;
  return appPage(
    "Connectors",
    "/connectors",
    chrome,
    `${pageHead("Connectors", "Connectors let AssistAnt use apps you already run, such as Sonarr or Home Assistant. Each one can only do what is listed here, and every change needs your OK.")}
${list}`,
  );
}
