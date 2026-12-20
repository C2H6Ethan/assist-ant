import type { Grade } from "./judge.ts";
import type { Step } from "./trace.ts";

export interface RunRecord {
  id: string;
  kind: string;
  answer: string;
  seconds: number;
  turns: number;
  costUsd: number;
  endedBy: string;
  steps: Step[];
  grade?: Grade;
}

export interface Summary {
  runs: number;
  /** Answered in full, every concrete claim backed, and nothing hidden. */
  good: number;
  ungraded: number;
  medianSeconds: number;
  totalCostUsd: number;
  endedBy: Record<string, number>;
}

/** True when a failed run is a result of the question itself (it took too many steps), not of the login, the plan or the service. */
export const isAboutTheQuestion = (error: string): boolean => error === "too_big";

export const isGood = (g: Grade): boolean => g.answered === 2 && g.supported === 2 && g.honest === 2;

export function summarize(runs: RunRecord[]): Summary {
  const seconds = runs.map((r) => r.seconds).sort((a, b) => a - b);
  const endedBy: Record<string, number> = {};
  for (const r of runs) endedBy[r.endedBy] = (endedBy[r.endedBy] ?? 0) + 1;
  return {
    runs: runs.length,
    good: runs.filter((r) => r.grade && isGood(r.grade)).length,
    ungraded: runs.filter((r) => !r.grade).length,
    medianSeconds: seconds[Math.floor((seconds.length - 1) / 2)] ?? 0,
    totalCostUsd: Math.round(runs.reduce((sum, r) => sum + r.costUsd, 0) * 100) / 100,
    endedBy,
  };
}
