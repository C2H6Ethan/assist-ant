import type { BackupInfo } from "../../backup/store.ts";
import { appPage, esc, postForm, type Chrome } from "../html.ts";
import { daysAgo, sizeLabel } from "./format.ts";
import { notice, pageHead, rowList, section, type Row } from "./layout.ts";

const RESULT_TEXT: Record<string, string> = { made: "Backup finished." };

export interface BackupView {
  backups: BackupInfo[];
  folder: string;
  now: number;
  timeZone: string;
  /** Set after pressing a button: a word from RESULT_TEXT. */
  result?: string | undefined;
  /** Set when a backup could not be made. */
  problem?: string | undefined;
}

export const dayText = (at: number, timeZone: string): string => new Date(at).toLocaleDateString("en-GB", { day: "numeric", month: "long", timeZone });

export function backupPage(view: BackupView, chrome: Chrome): string {
  const { backups, now, timeZone } = view;
  const latest = backups[0];
  const banner = view.problem
    ? notice("error", view.problem)
    : view.result && Object.hasOwn(RESULT_TEXT, view.result) && latest
      ? `${notice("info", `${RESULT_TEXT[view.result]} Saved as ${latest.name}, ${sizeLabel(latest.bytes)}.`)}\n<p><a href="/backup/download?name=${encodeURIComponent(latest.name)}">Download it</a></p>`
      : "";
  const summary: Row[] = [
    latest
      ? { label: "Last backup", state: daysAgo(latest.at, now, timeZone), hint: `${dayText(latest.at, timeZone)}, ${sizeLabel(latest.bytes)}` }
      : { label: "Last backup", state: "No backup yet", hint: "Back up now, so you can go back after a mistake.", problem: true },
    { label: "What is inside", state: "What it remembers, skills, watches and history", hint: "No passwords or keys. On a new computer you enter them again. It does hold personal details, such as an address you told AssistAnt, so keep a downloaded file private." },
    { label: "Saved in", state: view.folder, hint: "A folder on the AssistAnt computer. Download a copy to keep one somewhere else too." },
  ];
  const list = backups.length
    ? `<div class="group">\n${backups
        .map(
          (b) =>
            `<div class="row"><span class="k">${esc(dayText(b.at, timeZone))}</span><span class="v"><span>${esc(sizeLabel(b.bytes))}</span><span class="hint">${esc(b.name)}</span></span><span class="a"><a href="/backup/download?name=${encodeURIComponent(b.name)}">Download</a> <a href="/backup/restore?name=${encodeURIComponent(b.name)}">Restore</a></span></div>`,
        )
        .join("\n")}\n</div>`
    : "";
  return appPage(
    "Backup",
    "/backup",
    chrome,
    `${pageHead("Backup", "A backup is a copy of what AssistAnt remembers and has learned, so you can go back after a mistake.")}
${banner}
${rowList(summary)}
${postForm("/backup/create", chrome.csrf, "", { label: "Back up now" })}
${section("Your backups", backups.length ? "The newest first. Restore puts one back after you approve it on the Needs your OK page." : "None yet.", list)}`,
  );
}
