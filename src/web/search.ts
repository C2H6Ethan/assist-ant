import { writeAtomic } from "../storage/atomic-file.ts";
import { isBoolean, readField } from "../storage/json-file.ts";
import { createWebHealth, type WebStatus } from "./health.ts";
import type { SelfTestResult } from "./selftest.ts";

export interface SearchStatus extends WebStatus {
  /** A browser comes with this install. */
  configured: boolean;
  /** The owner's switch. Web tasks run only when it is on and the browser passed its test (`enabled`). */
  on: boolean;
}

export interface WebSearch {
  status(): SearchStatus;
  set(on: boolean): Promise<void>;
  /** Tests the browser when the last test is old enough. */
  tick(): Promise<void>;
}

/** Web search: built in, on unless the owner turned it off, and only ever while the browser's safety test passes. */
export function createWebSearch(options: { path: string; configured: boolean; check: () => Promise<SelfTestResult>; onChange: () => void; now?: () => number }): WebSearch {
  let on = readField(options.path, "on", isBoolean) ?? true;
  const health = createWebHealth({ check: options.check, onChange: options.onChange, ...(options.now ? { now: options.now } : {}) });
  return {
    status: () => ({ ...health.status(), configured: options.configured, on, ...(on ? {} : { enabled: false, problems: [] }) }),
    async set(next) {
      writeAtomic(options.path, JSON.stringify({ on: next }));
      on = next;
      if (on && options.configured) await health.refresh();
      options.onChange();
    },
    async tick() {
      if (on && options.configured) await health.tick();
    },
  };
}
