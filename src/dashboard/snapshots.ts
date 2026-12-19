import { TURN_ON_KIND } from "../confirm/dashboard-changes.ts";
import { join } from "node:path";
import { buildChanges, lastAuditLines } from "../audit/history.ts";
import type { ChangeLog } from "../digest/changes.ts";
import type { Install } from "../connectors/request.ts";
import type { FactStore } from "../memory/facts.ts";
import type { SkillStore } from "../skills/store.ts";
import type { UsageLog } from "../usage/usage.ts";
import type { WatchStore } from "../watch/store.ts";
import type { WebHealth } from "../web/health.ts";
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
  webConfigured: boolean;
  webHealth: WebHealth;
  usage: UsageLog;
  dailyRequestCap: number;
  facts: FactStore;
  skills: SkillStore;
  watches: WatchStore;
  changes: ChangeLog;
  backups: Pick<BackupStore, "list">;
  confirmation: Pick<Confirmation, "awaitingDashboard">;
  dataDir: string;
  now: () => number;
}

const NINETY_DAYS = 90 * 86_400_000;

export function createViews(sources: ViewSources): Views {
  const { installs, webHealth, usage, facts, skills, watches } = sources;
  return {
    overview() {
      const web = webHealth.status();
      return {
        connectors: installs().map((i) => ({ id: i.manifest.id, title: i.manifest.title, reads: i.manifest.reads.length, changes: i.manifest.writes.length })),
        web: { configured: sources.webConfigured, enabled: web.enabled, problems: web.problems },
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
    knowledge: () => ({
      facts: [...facts.list()].sort((a, b) => b.savedOn.localeCompare(a.savedOn)).map((f) => ({ key: f.key, text: f.text, savedOn: f.savedOn })),
      skills: skills.list().map((s) => ({ name: s.name, description: s.description, origin: s.origin })),
      watches: watches.list().map((w) => ({ name: w.name, state: w.state, everyMinutes: w.everyMinutes })),
    }),
    history: () => ({
      requests: { today: usage.today()?.requests ?? 0, limit: sources.dailyRequestCap, lastSevenDays: usage.days(7).reduce((sum, d) => sum + d.requests, 0) },
      changes: buildChanges({ auditLines: lastAuditLines(join(sources.dataDir, "audit.jsonl"), 5000), memoryChanges: sources.changes.since(sources.now() - NINETY_DAYS), limit: 50 }),
    }),
  };
}
