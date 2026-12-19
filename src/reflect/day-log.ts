import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { writeAtomic } from "../storage/atomic-file.ts";
import { looksLikeSecret } from "../secrets/guard.ts";

/**
 * What the night job may learn from. `read_untrusted` marks a read that returned outside text: the entry
 * names the read but holds none of the text, and it can never be cited as evidence.
 */
export type DayKind = "owner" | "read" | "read_untrusted";

export interface DayEntry {
  id: string;
  at: string;
  kind: DayKind;
  text: string;
}

export interface DayLog {
  /** Adds an entry and returns its id, or undefined when the text looks like a secret. */
  record(entry: { kind: DayKind; text: string }): string | undefined;
  /** Entries made at or after the given time (ms since the epoch), oldest first. */
  since(ms: number): DayEntry[];
}

const MAX_TEXT = 500;
const KEEP_MS = 48 * 3_600_000;

/** The owner's messages and structured read results of the last two days, in one private file. Model replies are never written here. */
export function createDayLog(path: string, options: { now?: () => number } = {}): DayLog {
  const now = options.now ?? Date.now;
  const load = (): DayEntry[] => {
    if (!existsSync(path)) return [];
    return readFileSync(path, "utf8")
      .split("\n")
      .filter(Boolean)
      .flatMap((line) => {
        try {
          const e = JSON.parse(line) as Partial<DayEntry>;
          return typeof e.id === "string" && typeof e.at === "string" && typeof e.text === "string" && (e.kind === "owner" || e.kind === "read" || e.kind === "read_untrusted") ? [e as DayEntry] : [];
        } catch {
          return [];
        }
      });
  };

  return {
    record({ kind, text }) {
      const clean = text.replace(/\s+/g, " ").trim().slice(0, MAX_TEXT);
      if (clean === "" || looksLikeSecret(clean)) return undefined;
      const entries = load();
      const next = entries.reduce((max, e) => Math.max(max, Number(e.id.slice(1)) || 0), 0) + 1;
      const entry: DayEntry = { id: `e${next}`, at: new Date(now()).toISOString(), kind, text: clean };
      const fresh = entries.filter((e) => Date.parse(e.at) >= now() - KEEP_MS);
      if (fresh.length !== entries.length) writeAtomic(path, `${[...fresh, entry].map((e) => JSON.stringify(e)).join("\n")}\n`);
      else {
        mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
        appendFileSync(path, `${JSON.stringify(entry)}\n`, { mode: 0o600 });
      }
      return entry.id;
    },
    since: (ms) => load().filter((e) => Date.parse(e.at) >= ms),
  };
}
