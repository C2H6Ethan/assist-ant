import { TURN_ON_KIND } from "../confirm/dashboard-changes.ts";
import { join } from "node:path";
import { buildChanges, lastAuditLines } from "../audit/history.ts";
import type { ChangeLog } from "../audit/changes.ts";
import type { Install } from "../connectors/request.ts";
import type { FactStore } from "../memory/facts.ts";
import type { SkillStore } from "../skills/store.ts";
import type { UsageLog } from "../usage/usage.ts";
import type { WatchStore } from "../watch/store.ts";
import type { WebSearch } from "../web/search.ts";
import type { BackupStore } from "../backup/store.ts";
import type { Confirmation } from "../confirm/confirmation.ts";
import type { History, Knowledge, Overview, Waiting } from "./overview.ts";

/** What the Dashboard may ask the running assistant. Each call gives a fresh snapshot of plain facts, never a secret. */
export interface Views {
  overview(): Overview;
  knowledge(): Knowledge;
  history(): History;
  waiting(): Waiting | undefined;
}

export interface ViewSources {
  installs: () => Install[];
  webHealth: Pick<WebSearch, "status">;
  usage: UsageLog;
  dailyRequestCap: number;
  facts: FactStore;
  skills: SkillStore;
  watches: WatchStore;
  changes: ChangeLog;
  limits: { maxFacts: number; maxLearnedSkills: number };
  backups: Pick<BackupStore, "list">;
  confirmation: Pick<Confirmation, "awaitingDashboard">;
  dataDir: string;
  now: () => number;
}

const NINETY_DAYS = 90 * 86_400_000;
/** How long something counts as new on "What it knows". */
const NEW_FOR = 7 * 86_400_000;
/** A list counts as nearly full from four fifths of its limit, early enough to tidy up. */
const nearly = (used: number, limit: number): string | undefined => (used >= limit * 0.8 ? `${used} of ${limit} used. Remove some to make room.` : undefined);

export function createViews(sources: ViewSources): Views {
  const { installs, webHealth, usage, facts, skills, watches } = sources;
  return {
    overview() {
      const web = webHealth.status();
      return {
        connectors: installs().map((i) => ({ id: i.manifest.id, title: i.manifest.title, reads: i.manifest.reads.length, changes: i.manifest.writes.length })),
        web: { configured: web.configured, on: web.on, enabled: web.enabled, problems: web.problems },
        requestsToday: { used: usage.today()?.requests ?? 0, limit: sources.dailyRequestCap },
        backup: (() => {
          const newest = sources.backups.list()[0];
          return newest ? { lastAt: newest.at } : {};
        })(),
        knows: { facts: facts.list().length, skills: skills.list().length, watches: watches.list().length },
      };
    },
    waiting() {
      const action = sources.confirmation.awaitingDashboard();
      const app = action?.kind === TURN_ON_KIND ? action.params["id"] : undefined;
      return action ? { id: action.id, summary: action.summary, ...(typeof app === "string" ? { turnsOn: app } : {}), ...(action.note ? { note: action.note } : {}), where: action.origin, ...(action.room ? { room: action.room } : {}), askedAt: action.createdAt, expiresAt: action.expiresAt } : undefined;
    },
    knowledge() {
      const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);
      const today = day(sources.now());
      const since = day(sources.now() - NEW_FOR);
      const isNew = (date: string | undefined) => date !== undefined && date > since;
      const known = facts.list();
      const listed = skills.list();
      const full = { facts: nearly(known.length, sources.limits.maxFacts), skills: nearly(listed.filter((s) => s.origin === "learned").length, sources.limits.maxLearnedSkills) };
      return {
        facts: [...known]
          .sort((a, b) => b.savedOn.localeCompare(a.savedOn))
          .map((f) => ({ key: f.key, text: f.text, savedOn: f.savedOn, isNew: isNew(f.savedOn), due: f.reviewAfter !== undefined && f.reviewAfter <= today })),
        skills: listed.map((s) => ({ name: s.name, description: s.description, origin: s.origin, isNew: isNew(s.updatedOn) })),
        watches: watches.list().map((w) => ({ name: w.name, state: w.state, everyMinutes: w.everyMinutes })),
        ...(full.facts || full.skills ? { nearlyFull: { ...(full.facts ? { facts: full.facts } : {}), ...(full.skills ? { skills: full.skills } : {}) } } : {}),
      };
    },
    history: () => ({
      requests: { today: usage.today()?.requests ?? 0, limit: sources.dailyRequestCap, lastSevenDays: usage.days(7).reduce((sum, d) => sum + d.requests, 0) },
      changes: buildChanges({ auditLines: lastAuditLines(join(sources.dataDir, "audit.jsonl"), 5000), memoryChanges: sources.changes.since(sources.now() - NINETY_DAYS), limit: 50 }),
    }),
  };
}
