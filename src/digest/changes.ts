import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";

export type ChangeKind = "fact_saved" | "fact_forgotten" | "skill_saved" | "skill_changed" | "skill_deleted" | "undone";

/** What a store reports after it changed something. Names only: no fact or skill text goes into the log. */
export interface ChangeEvent {
  kind: ChangeKind;
  name: string;
}
export type ChangeRecorder = (event: ChangeEvent) => void;

export interface Change extends ChangeEvent {
  at: string;
}

export interface ChangeLog {
  record: ChangeRecorder;
  /** Entries made at or after the given time (ms since the epoch), oldest first. Damaged lines are skipped. */
  since(ms: number): Change[];
}

/** `changes.jsonl`: one line per change the assistant made to its own notes. The weekly digest is built from it (design: Reflection and digest). */
export function createChangeLog(path: string, options: { now?: () => number } = {}): ChangeLog {
  const now = options.now ?? Date.now;
  return {
    record(event) {
      mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
      appendFileSync(path, `${JSON.stringify({ at: new Date(now()).toISOString(), kind: event.kind, name: event.name })}\n`, { mode: 0o600 });
    },
    since(ms) {
      if (!existsSync(path)) return [];
      return readFileSync(path, "utf8")
        .split("\n")
        .filter(Boolean)
        .flatMap((line) => {
          try {
            const c = JSON.parse(line) as Partial<Change>;
            return typeof c.at === "string" && typeof c.kind === "string" && typeof c.name === "string" && Date.parse(c.at) >= ms ? [c as Change] : [];
          } catch {
            return [];
          }
        });
    },
  };
}
