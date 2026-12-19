import { readFileSync } from "node:fs";
import type { Change } from "../digest/changes.ts";

export interface HistoryEntry {
  at: number;
  text: string;
  how?: string;
}

const HOW: Record<string, string> = { telegram: "You said yes on Telegram", voice: "You said yes by voice", dashboard: "You approved it on the Dashboard" };
const NOT_DONE: Record<string, string> = { expired: "Time ran out before you answered", cancelled: "You did not confirm it", denied: "You refused it on the Dashboard" };
const words = (name: string): string => name.replace(/_/g, " ");

const MEMORY_TEXT: Record<Change["kind"], (name: string) => string> = {
  fact_saved: (n) => `Remembered: ${words(n)}`,
  fact_forgotten: (n) => `Forgot: ${words(n)}`,
  skill_saved: (n) => `Learned a skill: ${n}`,
  skill_changed: (n) => `Updated a skill: ${n}`,
  skill_deleted: (n) => `Removed a skill: ${n}`,
  undone: (n) => `Took back the last change: ${words(n)}`,
};

interface ActionLine {
  time?: string;
  kind?: string;
  outcome?: string;
  detail?: { summary?: string; origin?: string };
}

function fromAudit(line: string): HistoryEntry | undefined {
  let entry: ActionLine;
  try {
    entry = JSON.parse(line) as ActionLine;
  } catch {
    return undefined;
  }
  if (entry.kind !== "action" || !entry.outcome || !entry.time || !entry.detail?.summary) return undefined;
  const at = Date.parse(entry.time);
  if (Number.isNaN(at)) return undefined;
  const summary = entry.detail.summary;
  if (entry.outcome === "ok" || entry.outcome === "failed") {
    const how = HOW[entry.detail.origin ?? ""];
    return { at, text: `${entry.outcome === "ok" ? "Done" : "Did not work"}: ${summary}`, ...(how ? { how } : {}) };
  }
  const why = NOT_DONE[entry.outcome];
  return why ? { at, text: `Cancelled: ${summary}`, how: why } : undefined; // "proposed" and "started" are not results
}

/** The owner-facing list of changes: finished actions from the audit log, and what the assistant remembered or learned. Newest first. */
export function buildChanges(input: { auditLines: string[]; memoryChanges: Change[]; limit: number }): HistoryEntry[] {
  const actions = input.auditLines.map(fromAudit).filter((e): e is HistoryEntry => e !== undefined);
  const memory = input.memoryChanges.map((c): HistoryEntry => ({ at: Date.parse(c.at), text: MEMORY_TEXT[c.kind](c.name) }));
  return [...actions, ...memory]
    .filter((e) => !Number.isNaN(e.at))
    .sort((a, b) => b.at - a.at)
    .slice(0, input.limit);
}

/** The last `max` lines of the audit file, or none when it does not exist yet. The file is at most a few MB (it rotates). */
export function lastAuditLines(path: string, max: number): string[] {
  try {
    return readFileSync(path, "utf8").split("\n").filter(Boolean).slice(-max);
  } catch {
    return [];
  }
}
