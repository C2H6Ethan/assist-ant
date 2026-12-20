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
      ? { label: "Web search", state: "Not available", hint: "It comes with the Docker install.", href: "/web-search" }
      : !web.on
        ? { label: "Web search", state: "Off", hint: "You turned it off.", href: "/web-search" }
        : web.enabled
          ? { label: "Web search", state: "On", hint: "It can look things up online, such as a menu.", href: "/web-search" }
          : { label: "Web search", state: "Not working", hint: web.problems.join(" ") || "The browser did not answer.", href: "/web-search", problem: true },
    // Shown only when it is near: at other times it reads like a limit of the Claude account.
    ...(today.used >= today.limit
      ? [{ label: "Requests today", state: "Daily limit reached", hint: `${today.used} of ${today.limit}, AssistAnt’s own safety limit. It answers again after midnight.`, problem: true }]
      : today.used >= today.limit * 0.8
        ? [{ label: "Requests today", state: `${today.used} of ${today.limit}`, hint: "AssistAnt’s own safety limit, not your Claude account’s." }]
        : []),
    connectors.length === 0
      ? { label: "Connectors", state: "None yet", href: "/connectors" }
      : { label: "Connectors", state: `${connectors.length} on`, hint: connectors.map((c) => c.title).join(", "), href: "/connectors" },
    overview.backup.lastAt === undefined
      ? { label: "Backup", state: "No backup yet", hint: "Back up now, so you can go back after a mistake.", href: "/backup", problem: true }
      : clock.now - overview.backup.lastAt > OLD_BACKUP_DAYS * 86_400_000
        ? { label: "Backup", state: daysAgo(overview.backup.lastAt, clock.now, clock.timeZone), hint: "Back up now, so you can go back after a mistake.", href: "/backup", problem: true }
        : { label: "Backup", state: daysAgo(overview.backup.lastAt, clock.now, clock.timeZone), href: "/backup" },
    { label: "What it knows", state: `${plural(knows.facts, "fact")}, ${plural(knows.skills, "skill")}, ${plural(knows.watches, "watch", "watches")}`, href: "/what-it-knows" },
  ];
  const ordered = [...rows.filter((r) => r.problem), ...rows.filter((r) => !r.problem)];
  return appPage(
    "Home",
    "/",
    chrome,
    `${pageHead("Home", "Type to AssistAnt on the Talk page. The rest of this Dashboard is for setup.")}
<div class="group">
${ordered.map(rowHtml).join("\n")}
</div>`,
  );
}
