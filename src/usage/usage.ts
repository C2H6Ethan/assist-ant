import { dayIn } from "../text/day.ts";
import { writeAtomic } from "../storage/atomic-file.ts";
import { readJson } from "../storage/json-file.ts";

export interface DayUsage {
  day: string;
  requests: number;
  costUsd: number;
}

export interface UsageLog {
  record(use: { profile: string; costUsd: number }): void;
  /** Today's use, or nothing yet. */
  today(): DayUsage | undefined;
  /** The last `n` days that have any use, oldest first. */
  days(n: number): DayUsage[];
}

const KEEP_DAYS = 30;
const round = (n: number): number => Math.round(n * 1e6) / 1e6;

/** Requests and estimated cost per local day, in one small file. Kept 30 days. */
export function createUsageLog(path: string, options: { now?: () => number; timeZone?: string } = {}): UsageLog {
  const now = options.now ?? Date.now;
  const dayOf = (ms: number): string => dayIn(ms, options.timeZone);
  const load = (): DayUsage[] => {
    const raw = readJson<unknown>(path, []);
    return Array.isArray(raw) ? raw.filter((d): d is DayUsage => typeof d?.day === "string" && typeof d.requests === "number" && typeof d.costUsd === "number") : [];
  };
  return {
    record({ costUsd }) {
      const days = load();
      const today = dayOf(now());
      const entry = days.find((d) => d.day === today);
      if (entry) {
        entry.requests += 1;
        entry.costUsd = round(entry.costUsd + costUsd);
      } else days.push({ day: today, requests: 1, costUsd: round(costUsd) });
      writeAtomic(path, JSON.stringify(days.sort((a, b) => a.day.localeCompare(b.day)).slice(-KEEP_DAYS)));
    },
    today: () => load().find((d) => d.day === dayOf(now())),
    days: (n) => load().sort((a, b) => a.day.localeCompare(b.day)).slice(-n),
  };
}

const money = (n: number): string => `$${n.toFixed(2)}`;

/** The `/usage` answer: today against the daily cap, and the last seven days. */
export function describeUsage(days: DayUsage[], today: string, dailyCap: number): string {
  const now = days.find((d) => d.day === today);
  const week = days.reduce((sum, d) => ({ requests: sum.requests + d.requests, costUsd: sum.costUsd + d.costUsd }), { requests: 0, costUsd: 0 });
  return [
    `Today: ${now?.requests ?? 0} of ${dailyCap} requests, about ${money(now?.costUsd ?? 0)} (an estimate; a subscription is not charged per request).`,
    `Last 7 days: ${week.requests} requests, about ${money(week.costUsd)}.`,
  ].join("\n");
}
