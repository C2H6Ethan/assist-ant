import { appPage, type Chrome } from "../html.ts";
import type { Overview } from "../overview.ts";
import type { ClaudeStatus } from "./claude.ts";
import { STATE } from "./claude.ts";
import { daysAgo } from "./format.ts";
import { pageHead, plural, rowHtml, type Row } from "./layout.ts";

/** A backup older than this is raised on Home as something to do. */
const OLD_BACKUP_DAYS = 10;

export function homePage(claude: ClaudeStatus, overview: Overview, clock: { now: number; timeZone: string }, chrome: Chrome): string {
  const { web, requestsToday: today, knows, connectors } = overview;
  const rows: Row[] = [
    claude.connected && claude.expiresSoon
      ? { label: "Claude", state: "Key expires soon", hint: "A subscription key lasts one year. Make a new one with claude setup-token and paste it on the Claude page.", href: "/claude", problem: true }
      : claude.connected
      ? { label: "Claude", state: "Key saved", hint: `Used ${STATE[claude.kind]}.`, href: "/claude" }
      : { label: "Claude", state: "Not connected", hint: "AssistAnt can't answer until Claude is connected. Add your key.", href: "/claude", problem: true },
    !web.configured
      ? { label: "Web search", state: "Not set up", hint: "Looking things up online needs the browser that comes with the install guide's web option." }
      : web.enabled
        ? { label: "Web search", state: "On", hint: "It can look things up online, such as a menu." }
        : { label: "Web search", state: "Off", hint: `The safety check failed: ${web.problems.join(" ") || "the browser did not answer."}`, problem: true },
    today.used >= today.limit
      ? { label: "Requests today", state: "Daily limit reached", hint: `${today.used} of ${today.limit}. AssistAnt answers again after midnight.`, problem: true }
      : { label: "Requests today", state: `${today.used} of ${today.limit}` },
    connectors.length === 0
      ? { label: "Connectors", state: "None yet", href: "/connectors" }
      : { label: "Connectors", state: plural(connectors.length, "connector"), hint: connectors.map((c) => c.title).join(", "), href: "/connectors" },
    overview.backup.lastAt === undefined
      ? { label: "Backup", state: "No backup yet", hint: "Back up now, so you can go back after a mistake.", href: "/backup", problem: true }
      : clock.now - overview.backup.lastAt > OLD_BACKUP_DAYS * 86_400_000
        ? { label: "Backup", state: daysAgo(overview.backup.lastAt, clock.now, clock.timeZone), hint: "Back up now, so you can go back after a mistake.", href: "/backup", problem: true }
        : { label: "Backup", state: daysAgo(overview.backup.lastAt, clock.now, clock.timeZone), href: "/backup" },
    { label: "What it knows", state: `${plural(knows.facts, "fact")}, ${plural(knows.skills, "skill")}, ${plural(knows.watches, "watch", "watches")}` },
  ];
  const ordered = [...rows.filter((r) => r.problem), ...rows.filter((r) => !r.problem)];
  return appPage(
    "Home",
    "/",
    chrome,
    `${pageHead("Home", "Talk to AssistAnt in Telegram, or say “Hey Jarvis” near a room speaker. This Dashboard is for setup; you rarely need it.")}
<div class="group">
${ordered.map(rowHtml).join("\n")}
</div>`,
  );
}
