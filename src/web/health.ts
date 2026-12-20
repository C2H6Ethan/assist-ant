import type { SelfTestResult } from "./selftest.ts";

export interface WebStatus {
  enabled: boolean;
  /** Plain sentences saying why web tasks are off (empty when on). */
  problems: string[];
  checkedAt?: number;
}

export interface WebHealth {
  status(): WebStatus;
  /** Run the browser self-test now. */
  refresh(): Promise<void>;
  /** Run it only when the last one is old enough. Called from the regular job tick. */
  tick(): Promise<void>;
}

/** The browser starts beside AssistAnt and is often not up at the first test, so the first failures are retried soon. */
const STARTUP_RETRIES_MS = [5_000, 10_000, 20_000, 30_000, 60_000];

/** Web tasks are on only while the latest browser self-test passed. Until the first test they are off. */
export function createWebHealth(options: { check: () => Promise<SelfTestResult>; now?: () => number; everyMs?: number; later?: (run: () => void, ms: number) => void }): WebHealth {
  const now = options.now ?? Date.now;
  const later = options.later ?? ((run, ms) => void setTimeout(run, ms).unref());
  const soon = [...STARTUP_RETRIES_MS];
  let planned = false;
  let state: WebStatus = { enabled: false, problems: ["The browser has not been checked yet."] };
  const refresh = async (): Promise<void> => {
    let result: SelfTestResult;
    try {
      result = await options.check();
    } catch {
      result = { ok: false, problems: ["The browser test could not run."] };
    }
    state = { enabled: result.ok, problems: result.problems, checkedAt: now() };
    if (result.ok) soon.length = 0; // it has started
    const wait = planned ? undefined : soon.shift();
    if (wait === undefined) return;
    planned = true;
    later(() => {
      planned = false;
      if (!state.enabled) void refresh();
    }, wait);
  };
  return {
    status: () => state,
    refresh,
    async tick() {
      // While it fails, try again soon: often the browser was only still starting.
      const wait = state.enabled ? (options.everyMs ?? 6 * 3_600_000) : 15 * 60_000;
      if (state.checkedAt === undefined || now() - state.checkedAt >= wait) await refresh();
    },
  };
}
