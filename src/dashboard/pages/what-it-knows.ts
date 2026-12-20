import { appPage, esc, postForm, type Chrome } from "../html.ts";
import type { Knowledge } from "../overview.ts";
import { dayLabel, every, LIST_LIMIT, sentence, WATCH_STATE } from "./format.ts";
import { notice, pageHead, rowList, section, type Row } from "./layout.ts";

const RESULT: { [key: string]: string } = {
  removed: "Removed.",
  missing: "That was already gone.",
};

export function whatItKnowsPage(knowledge: Knowledge, showAll: boolean, chrome: Chrome, result?: string): string {
  const remove = (kind: "fact" | "skill", name: string, label: string): string =>
    postForm(showAll ? "/what-it-knows/remove?all=1" : "/what-it-knows/remove", chrome.csrf, `<input type="hidden" name="kind" value="${kind}"><input type="hidden" name="name" value="${esc(name)}">`, { label: "Remove", primary: false, describe: `Remove ${label}` });
  const said = result !== undefined && Object.hasOwn(RESULT, result) ? RESULT[result] : undefined;
  /** What needs a look comes first, then what is new, so neither is hidden behind "Show all". */
  const first = <T extends { due?: boolean; isNew?: boolean }>(items: T[]): T[] => [...items].sort((a, b) => Number(b.due ?? false) - Number(a.due ?? false) || Number(b.isNew ?? false) - Number(a.isNew ?? false));
  const cut = <T,>(items: T[]): T[] => (showAll ? items : items.slice(0, LIST_LIMIT));
  const more = (count: number): string => (!showAll && count > LIST_LIMIT ? `<p><a href="/what-it-knows?all=1">Show all ${count}</a></p>` : "");
  /** One block of the page: its rows, a "Show all" link when cut, or the empty text when there is nothing. */
  const block = (title: string, intro: string, rows: Row[], total: number, empty: string): string =>
    section(title, rows.length || total ? intro : empty, `${rows.length ? rowList(rows) : ""}\n${more(total)}`);
  const SKILL_ORIGIN = { learned: "Learned by AssistAnt.", authored: "Added by you." };
  return appPage(
    "What it knows",
    "/what-it-knows",
    chrome,
    `${pageHead("What it knows", "What AssistAnt remembers about you, the skills it uses and what it watches for you. To change something, tell it, for example “I moved to Kreis 5”.")}
${said ? notice("info", said) : ""}
${block(
  "About you",
  `Saved only from your own words. ${knowledge.facts.length} ${knowledge.facts.length === 1 ? "fact" : "facts"}, the newest first.${knowledge.nearlyFull?.facts ? ` ${knowledge.nearlyFull.facts}` : ""}`,
  cut(first(knowledge.facts)).map((f) => ({ label: sentence(f.key.replace(/_/g, " ")), state: f.text, hint: `You said it on ${dayLabel(f.savedOn)}.${f.due ? " Is this still true?" : ""}`, ...(f.isNew ? { badge: "New" } : {}), action: remove("fact", f.key, sentence(f.key.replace(/_/g, " "))) })),
  knowledge.facts.length,
  "None yet. Tell it something to remember, for example “Remember that I live in Kreis 4”.",
)}
${block(
  "Skills",
  `Short how-to notes it follows. A skill can't give AssistAnt new powers.${knowledge.nearlyFull?.skills ? ` ${knowledge.nearlyFull.skills}` : ""}`,
  cut(first(knowledge.skills)).map((s) => ({ label: s.name, state: s.description, hint: SKILL_ORIGIN[s.origin], ...(s.isNew ? { badge: "New" } : {}), ...(s.origin === "learned" ? { action: remove("skill", s.name, s.name) } : {}) })),
  knowledge.skills.length,
  "None yet. AssistAnt learns them while it helps you.",
)}
${block(
  "Watches",
  "Checks it runs on a schedule. When something changes, it sends you a message. To stop one, say “Stop watching” and its name.",
  cut(knowledge.watches).map((w) => ({ label: w.name, state: WATCH_STATE[w.state], hint: every(w.everyMinutes), ...(w.state === "broken" ? { problem: true } : {}) })),
  knowledge.watches.length,
  "None yet. Ask, for example “Tell me when a new episode of my show has a date”.",
)}`,
  );
}

/** "Today 18:42", "Yesterday 21:10" or "16 Dec, 09:05", in the owner's time zone. */
