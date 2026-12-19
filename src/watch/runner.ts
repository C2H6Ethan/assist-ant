import { squash } from "../text/squash.ts";
import { evaluate, extractPath } from "./evaluate.ts";
import type { Watch, WatchStore } from "./store.ts";

interface ReadCall {
  pack: string;
  op: string;
  params: Record<string, unknown>;
}
type ReadAnswer = { ok: true; data: unknown; tainted: boolean } | { ok: false; error: string };

export interface WatchRunner {
  /** Runs the jobs that are due. Safe to call often. */
  tick(): Promise<void>;
}

const MAX_SHOWN = 60;
/** The value as shown to the owner: one line, short. Page text can be long or hold line breaks, and it is never given to a model. */
const shown = (value: unknown): string => squash(String(value)).slice(0, MAX_SHOWN);
const MS_PER_MINUTE = 60_000;

/**
 * Checks stored watches with plain code: one read, one path, one comparison. The result goes only to the owner, as text built here.
 * A watch can never start a write. A model is not called at all on a run.
 */
export function createWatchRunner(deps: {
  store: WatchStore;
  now: () => number;
  read: (call: ReadCall) => Promise<ReadAnswer>;
  notify: (text: string) => Promise<void>;
  /** Reads allowed per day across all watches (the daily budget). */
  maxReadsPerDay: number;
}): WatchRunner {
  const due = (w: Watch): boolean => w.lastRunAt === undefined || deps.now() - w.lastRunAt >= w.everyMinutes * MS_PER_MINUTE;

  const run = async (w: Watch): Promise<void> => {
    deps.store.countRead();
    const answer = await deps.read(w.target);
    // Marked even on a failed read, so an unreachable service is tried again at the normal interval, not every tick.
    if (!answer.ok) return deps.store.update(w.id, { lastRunAt: deps.now() });
    const value = extractPath(answer.data, w.path);
    if (value === undefined) {
      deps.store.update(w.id, { lastRunAt: deps.now(), state: "broken" });
      if (w.state !== "broken") await deps.notify(`Watch "${w.name}" no longer works: the answer has no ${w.path}. Tell me what to look at, or delete it.`);
      return;
    }
    // An object or list is compared by its shortened JSON text, so 'changed' also works on it.
    const comparable = typeof value === "string" || typeof value === "number" || typeof value === "boolean" ? value : shown(JSON.stringify(value));
    const { met } = evaluate(w.condition, comparable, w.lastValue);
    deps.store.update(w.id, { lastRunAt: deps.now(), state: met ? "met" : "not_met", lastValue: comparable });
    // Said once when the condition turns true, and again each time a 'changed' watch sees a change.
    if (met && (w.state !== "met" || w.condition.kind === "changed")) await deps.notify(`Watch "${w.name}": the condition is met (${shown(value)}).`);
  };

  const runDue = async (): Promise<void> => {
    for (const w of deps.store.list().filter(due)) {
      if (deps.store.readsToday() >= deps.maxReadsPerDay) return;
      await run(w).catch(() => {});
    }
  };

  let ticking = false;
  return {
    async tick() {
      // A slow read must not overlap the next tick: two runs would write the same file.
      if (ticking) return;
      ticking = true;
      try {
        await runDue();
      } finally {
        ticking = false;
      }
    },
  };
}
