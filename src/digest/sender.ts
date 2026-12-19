import { existsSync, readFileSync } from "node:fs";
import { writeAtomic } from "../storage/atomic-file.ts";

export type Weekday = "mon" | "tue" | "wed" | "thu" | "fri" | "sat" | "sun";
const WEEKDAYS: Weekday[] = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];

/** The most recent moment, in local time, that is the given weekday at the given HH:MM and not after `now`. */
export function latestSlot(now: number, day: Weekday, hhmm: string): number {
  const [h = 0, m = 0] = hhmm.split(":").map(Number);
  const slot = new Date(now);
  slot.setHours(h, m, 0, 0);
  const back = (slot.getDay() - WEEKDAYS.indexOf(day) + 7) % 7;
  slot.setDate(slot.getDate() - back);
  if (slot.getTime() > now) slot.setDate(slot.getDate() - 7);
  return slot.getTime();
}

export interface DigestSender {
  /** Sends the digest when a week has passed since the last one. Safe to call often. */
  tick(): Promise<void>;
}

/** Sends on the configured weekday and time. The first call only starts the clock; the time of the last digest survives a restart. An empty digest sends nothing but the week is still used up. */
export function createDigestSender(deps: { day: Weekday; time: string; statePath: string; now: () => number; build: () => string; send: (text: string) => Promise<void> }): DigestSender {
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
      if (last >= latestSlot(deps.now(), deps.day, deps.time)) return;
      const text = deps.build();
      // Marked first: a failed send is not retried every hour, only next week.
      mark();
      if (text !== "") await deps.send(text);
    },
  };
}
