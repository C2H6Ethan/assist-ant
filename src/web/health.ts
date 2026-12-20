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

/** Web tasks are on only while the latest browser self-test passed. Until the first test they are off. */
export function createWebHealth(options: { check: () => Promise<SelfTestResult>; now?: () => number; everyMs?: number; onChange?: (status: WebStatus) => void }): WebHealth {
  const now = options.now ?? Date.now;
  let state: WebStatus = { enabled: false, problems: ["The browser has not been checked yet."] };
  const refresh = async (): Promise<void> => {
    let result: SelfTestResult;
    try {
      result = await options.check();
    } catch {
      result = { ok: false, problems: ["The browser test could not run."] };
    }
    const before = state.enabled;
    state = { enabled: result.ok, problems: result.problems, checkedAt: now() };
    if (before !== state.enabled) options.onChange?.(state);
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
