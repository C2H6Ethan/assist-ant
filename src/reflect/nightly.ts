import { existsSync, readFileSync } from "node:fs";
import { writeAtomic } from "../storage/atomic-file.ts";

export interface NightlyJob {
  /** Runs the job when it is the hour, it has not run today, and nothing else is going on. Safe to call often. */
  tick(): Promise<void>;
  /** Stops a running job, for example when the owner sends a request. */
  abort(): void;
}

const dayOf = (ms: number): string => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
};

export function createNightlyJob(deps: { statePath: string; now: () => number; hour: number; isIdle: () => boolean; run: (signal: AbortSignal) => Promise<void> }): NightlyJob {
  let controller: AbortController | undefined;
  const lastDay = (): string | undefined => {
    if (!existsSync(deps.statePath)) return undefined;
    try {
      const v = (JSON.parse(readFileSync(deps.statePath, "utf8")) as { lastRunDay?: unknown }).lastRunDay;
      return typeof v === "string" ? v : undefined;
    } catch {
      return undefined;
    }
  };

  return {
    async tick() {
      if (controller) return;
      const now = deps.now();
      if (new Date(now).getHours() < deps.hour || lastDay() === dayOf(now) || !deps.isIdle()) return;
      // Marked before running: a job that fails or is aborted is not repeated until tomorrow.
      writeAtomic(deps.statePath, JSON.stringify({ lastRunDay: dayOf(now) }));
      controller = new AbortController();
      try {
        await deps.run(controller.signal);
      } finally {
        controller = undefined;
      }
    },
    abort: () => controller?.abort(),
  };
}
