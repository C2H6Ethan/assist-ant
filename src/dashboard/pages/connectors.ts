import type { CatalogueEntry, InstallRow } from "../../connectors/install-store.ts";
import { appPage, esc, type Chrome } from "../html.ts";
import { pageHead, rowHtml, type Row } from "./layout.ts";

/** The list of apps that are added, and the way to add another. */
export function connectorsPage(rows: InstallRow[], summaries: Map<string, string>, canAddMore: boolean, chrome: Chrome, drafts: CatalogueEntry[] = []): string {
  const waiting = drafts.map((d) => rowHtml({ label: d.name, state: "Not set up", hint: d.summary, href: `/connectors/setup?app=${encodeURIComponent(d.id)}` }));
  const list = rows.length + waiting.length
    ? `<div class="group">\n${rows
        .map((r): string =>
          rowHtml({
            label: r.name,
            state: r.enabled ? "On" : "Off",
            hint: [summaries.get(r.id), r.fixed ? "Set in the config file." : undefined].filter(Boolean).join(" "),
            href: `/connectors/detail?app=${encodeURIComponent(r.id)}`,
          } satisfies Row),
        )
        .concat(waiting)
        .join("\n")}\n</div>`
    : `<div class="group"><div class="row"><span class="k">No connectors yet</span><span class="v"><span class="hint">A connector lets AssistAnt use an app you run, for example Sonarr to add shows.</span></span></div></div>`;
  return appPage(
    "Connectors",
    "/connectors",
    chrome,
    `${pageHead("Connectors", "Connectors let AssistAnt use apps you run and web services. Each one shows what it may do before you turn it on.")}
${list}
${canAddMore ? '<p class="after"><a class="btn btn-primary" href="/connectors/add">Add a connector</a></p>' : ""}`,
  );
}

/** The catalogue to pick from. */
export function addConnectorPage(catalogue: CatalogueEntry[], added: Set<string>, chrome: Chrome): string {
  const rows = catalogue
    .map((c) =>
      added.has(c.id)
        ? rowHtml({ label: c.name, state: "Already added", hint: c.summary, href: `/connectors/detail?app=${encodeURIComponent(c.id)}` })
        : `<a class="row" href="/connectors/setup?app=${encodeURIComponent(c.id)}"><span class="k">${esc(c.name)}</span><span class="v">${c.draft ? `<span class="s-warn">Not yet checked</span>` : ""}<span class="hint">${c.draft ? "Written by AssistAnt. " : ""}${esc(c.summary)}</span></span></a>`,
    )
    .join("\n");
  return appPage(
    "Add a connector",
    "/connectors",
    chrome,
    `<a class="back" href="/connectors">Connectors</a>
${pageHead("Add a connector", "Pick the app. The next page says what it needs.")}
<div class="group">\n${rows}\n</div>`,
  );
}
