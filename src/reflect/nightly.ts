import { existsSync, readFileSync } from "node:fs";
import { writeAtomic } from "../storage/atomic-file.ts";

export interface NightlyJob {
  /** Runs the job when it is the hour, it has not run today, and nothing else is going on. Safe to call often. */
  tick(): Promise<void>;
  /** Stops a running job, for example when the owner sends a request. */
  abort(): void;
}

const minutesOf = (hhmm: string): number => {
  const [h = 0, m = 0] = hhmm.split(":").map(Number);
  return h * 60 + m;
};
const minutesOfDay = (ms: number): number => new Date(ms).getHours() * 60 + new Date(ms).getMinutes();

const dayOf = (ms: number): string => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

export function createNightlyJob(deps: { statePath: string; now: () => number; time: string; isIdle: () => boolean; run: (signal: AbortSignal) => Promise<void> }): NightlyJob {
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
      if (minutesOfDay(now) < minutesOf(deps.time) || lastDay() === dayOf(now) || !deps.isIdle()) return;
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
