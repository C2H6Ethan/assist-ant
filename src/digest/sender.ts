import { existsSync, readFileSync } from "node:fs";
import { writeAtomic } from "../storage/atomic-file.ts";

const WEEK_MS = 7 * 86_400_000;

export interface DigestSender {
  /** Sends the digest when a week has passed since the last one. Safe to call often. */
  tick(): Promise<void>;
}

/** The first call only starts the clock. The time of the last digest survives a restart. An empty digest sends nothing but still restarts the week. */
export function createDigestSender(deps: { statePath: string; now: () => number; build: () => string; send: (text: string) => Promise<void> }): DigestSender {
  const lastSent = (): number | undefined => {
    if (!existsSync(deps.statePath)) return undefined;
    try {
      const value = (JSON.parse(readFileSync(deps.statePath, "utf8")) as { lastSentAt?: unknown }).lastSentAt;
      return typeof value === "number" ? value : undefined;
    } catch {
      return undefined;
    }
  };
  const mark = (): void => writeAtomic(deps.statePath, JSON.stringify({ lastSentAt: deps.now() }));

  return {
    async tick() {
      const last = lastSent();
      if (last === undefined) return mark();
      if (deps.now() - last < WEEK_MS) return;
      const text = deps.build();
      // Marked first: a failed send is not retried every hour, only next week.
      mark();
      if (text !== "") await deps.send(text);
    },
  };
}
