import type { BackupInfo } from "../../backup/store.ts";
import { appPage, esc, postForm, type Chrome } from "../html.ts";
import { dayText } from "./format.ts";
import { notice, pageHead, rowList } from "./layout.ts";

/** The question before a restore: what goes back, what is lost, what stays. A page, not a pop-up. */
export function restorePage(backup: BackupInfo, timeZone: string, chrome: Chrome, problem?: string): string {
  const day = dayText(backup.at, timeZone);
  return appPage(
    "Restore",
    "/backup",
    chrome,
    `<a class="back" href="/backup">Backup</a>
${pageHead(`Restore the backup from ${day}?`, "")}
${problem ? notice("error", problem) : ""}
${rowList([
  { label: "Goes back", state: `What AssistAnt remembers, its skills and watches, as on ${day}.` },
  { label: "Is lost", state: `Everything it remembered or learned after ${day}. To keep it, back up now first.` },
  { label: "Stays the same", state: "Your login, the Claude key, connectors and their keys." },
])}
<p class="hint">Next, the change waits on the Needs your OK page for your approval.</p>
${postForm("/backup/restore", chrome.csrf, `<input type="hidden" name="name" value="${esc(backup.name)}">`, { label: "Restore" })}
<p class="after"><a href="/backup">Cancel</a></p>`,
  );
}

export const restoreSummary = (backup: BackupInfo, timeZone: string): string =>
  `restore the backup from ${dayText(backup.at, timeZone)}. What AssistAnt remembered, learned or watched after that day is replaced. The current files are first copied into a folder called before-restore, in case you need them`;
