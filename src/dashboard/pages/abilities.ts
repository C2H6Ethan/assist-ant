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

/** What it may do as short lists. For a drafted connector each change also shows what code would send: its words are the model's. */
export function abilitiesHtml(entry: CatalogueEntry): string {
  const request = (item: string): string => {
    const write = entry.draft ? entry.manifest.writes.find((w) => item === w.description || item.startsWith(`${w.description} (say`)) : undefined;
    return write ? `<span class="hint">${esc(sends(write))}</span>` : "";
  };
  const lists = abilitiesOf(entry.manifest)
    .map((g) => `<h3>${esc(g.title)}</h3>\n<ul>${g.items.map((item) => `<li>${esc(item)}${request(item)}</li>`).join("")}</ul>`)
    .join("\n");
  const reads = entry.manifest.reads.map((r) => `<li><code>${esc(`${r.method} ${r.path}`)}</code> ${esc(r.description)}</li>`).join("");
  const details = entry.draft ? `\n<details><summary>Technical details</summary><ul>${reads}</ul></details>` : "";
  return `<div class="abilities">\n${lists}${details}\n</div>`;
}
