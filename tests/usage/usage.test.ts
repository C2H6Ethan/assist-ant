import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createUsageLog, describeUsage } from "../../src/usage/usage.ts";

describe("usage log", () => {
  it("adds up requests and estimated cost per local day, and survives a restart", () => {
    const path = join(mkdtempSync(join(tmpdir(), "usage-")), "usage.json");
    let now = new Date(2026, 11, 19, 10).getTime();
    const log = createUsageLog(path, { now: () => now });
    log.record({ profile: "home", costUsd: 0.012 });
    log.record({ profile: "home", costUsd: 0.008 });
    log.record({ profile: "reflect", costUsd: 0.01 });
    now += 24 * 3_600_000;
    log.record({ profile: "home", costUsd: 0.5 });
    const again = createUsageLog(path, { now: () => now });
    expect(again.days(7)).toEqual([
      { day: "2026-12-19", requests: 3, costUsd: 0.03 },
      { day: "2026-12-20", requests: 1, costUsd: 0.5 },
    ]);
  });

  it("keeps only the last 30 days", () => {
    const path = join(mkdtempSync(join(tmpdir(), "usage-")), "usage.json");
    let now = new Date(2026, 10, 1).getTime();
    const log = createUsageLog(path, { now: () => now });
    for (let i = 0; i < 45; i++) {
      log.record({ profile: "home", costUsd: 0 });
      now += 24 * 3_600_000;
    }
    expect(log.days(100)).toHaveLength(30);
  });

  it("counts the day in the owner's time zone, so late evening in UTC is already tomorrow in Zurich", () => {
    const path = join(mkdtempSync(join(tmpdir(), "usage-")), "usage.json");
    const lateUtc = Date.parse("2026-12-19T23:30:00Z"); // 00:30 on the 20th in Zurich
    const zurich = createUsageLog(path, { now: () => lateUtc, timeZone: "Europe/Zurich" });
    zurich.record({ profile: "home", costUsd: 0 });
    expect(zurich.days(1)[0]?.day).toBe("2026-12-20");
    expect(zurich.today()?.requests).toBe(1);
    expect(createUsageLog(path, { now: () => lateUtc + 2 * 3_600_000, timeZone: "Europe/Zurich" }).today()?.requests).toBe(1);
    expect(createUsageLog(path, { now: () => lateUtc, timeZone: "UTC" }).today()).toBeUndefined();
  });

  it("describes it in plain words", () => {
    expect(describeUsage([{ day: "2026-12-19", requests: 3, costUsd: 0.03 }], "2026-12-19", 100)).toBe(
      "Today: 3 of 100 requests, about $0.03 (an estimate; a subscription is not charged per request).\nLast 7 days: 3 requests, about $0.03.",
    );
    expect(describeUsage([], "2026-12-19", 100)).toBe("Today: 0 of 100 requests, about $0.00 (an estimate; a subscription is not charged per request).\nLast 7 days: 0 requests, about $0.00.");
  });
});
