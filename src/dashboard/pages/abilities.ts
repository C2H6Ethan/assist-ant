import { abilitiesOf } from "../../connectors/abilities.ts";
import type { CatalogueEntry } from "../../connectors/install-store.ts";
import { esc } from "../html.ts";

type Write = CatalogueEntry["manifest"]["writes"][number];

/** What a change sends: method, path, what the model fills in and what the draft fixed. */
const sends = (w: Write): string => {
  const given = Object.keys(w.params);
  const fixed = Object.entries({ ...w.fixed.query, ...w.fixed.body }).map(([key, value]) => `${key}=${JSON.stringify(value)}`);
  return [`${w.method} ${w.path}`, ...(given.length ? [`you give: ${given.join(", ")}`] : []), ...(fixed.length ? [`always: ${fixed.join(", ")}`] : [])].join(". ");
};

/** What it may do as short lists. A drafted connector also keeps every request, as code would send it, one click away. */
export function abilitiesHtml(entry: CatalogueEntry): string {
  const lists = abilitiesOf(entry.manifest)
    .map((g) => `<h3>${esc(g.title)}</h3>\n<ul>${g.items.map((item) => `<li>${esc(item)}</li>`).join("")}</ul>`)
    .join("\n");
  const requests = [...entry.manifest.reads.map((r) => `${r.method} ${r.path} (${r.description})`), ...entry.manifest.writes.map(sends)];
  const details = entry.draft ? `\n<details><summary>Technical details</summary><ul>${requests.map((line) => `<li><code>${esc(line)}</code></li>`).join("")}</ul></details>` : "";
  return `<div class="abilities">\n${lists}${details}\n</div>`;
}
