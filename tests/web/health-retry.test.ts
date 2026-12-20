import { describe, expect, it } from "vitest";
import { createWebHealth } from "../../src/web/health.ts";

describe("browser test timing", () => {
  it("tries again soon after a failure, and only rarely while all is well", async () => {
    let now = 0;
    let ok = false;
    let checks = 0;
    const health = createWebHealth({ check: async () => (checks++, { ok, problems: [] }), now: () => now });
    await health.tick();
    now += 15 * 60_000;
    ok = true;
    await health.tick();
    expect(checks).toBe(2);
    now += 15 * 60_000;
    await health.tick();
    expect(checks).toBe(2);
  });
});

describe("a browser that is still starting", () => {
  const run = (passesFrom: number) => {
    let checks = 0;
    const planned: { ms: number; run: () => void }[] = [];
    const health = createWebHealth({ check: async () => ({ ok: ++checks >= passesFrom, problems: [] }), later: (run, ms) => void planned.push({ run, ms }) });
    /** Runs what was planned, as if the time had passed. */
    const passTime = async () => {
      const waits: number[] = [];
      for (let next = planned.shift(); next; next = planned.shift()) {
        waits.push(next.ms);
        next.run();
        await new Promise((r) => setImmediate(r));
      }
      return waits;
    };
    return { health, passTime, checks: () => checks };
  };

  it("is tested again within seconds, until it passes", async () => {
    const { health, passTime } = run(3);
    await health.tick();
    expect(await passTime()).toEqual([5_000, 10_000]);
    expect(health.status().enabled).toBe(true);
  });

  it("is given up on after a few tries, leaving the slow retry", async () => {
    const { health, passTime, checks } = run(Infinity);
    await health.tick();
    await passTime();
    await health.tick(); // too soon for the slow retry, and no new burst
    expect(await passTime()).toEqual([]);
    expect(checks()).toBe(6);
  });
});
