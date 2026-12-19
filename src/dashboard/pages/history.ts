import { appPage, type Chrome } from "../html.ts";
import type { History } from "../overview.ts";
import { whenLabel } from "./format.ts";
import { pageHead, plural, rowList, section } from "./layout.ts";

export function historyPage(history: History, now: number, timeZone: string, chrome: Chrome): string {
  const changes = history.changes.length
    ? rowList(history.changes.map((c) => ({ label: whenLabel(c.at, now, timeZone), state: c.text, ...(c.how ? { hint: c.how } : {}) })))
    : "";
  return appPage(
    "History",
    "/history",
    chrome,
    `${pageHead("History", "What AssistAnt changed and how you said yes, newest first.")}
${section(
  "Requests",
  "How many times AssistAnt answered you.",
  rowList([
    { label: "Today", state: `${history.requests.today} of ${history.requests.limit}`, hint: `At ${history.requests.limit} it stops answering until midnight.` },
    { label: "Last 7 days", state: plural(history.requests.lastSevenDays, "request") },
  ]),
)}
${section("Changes", history.changes.length ? "Newest first." : "Nothing yet. When AssistAnt changes something for you, it shows up here.", changes)}`,
  );
}
