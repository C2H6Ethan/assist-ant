import { describe, expect, it } from "vitest";
import { createWebHealth } from "../../src/web/health.ts";

const HOUR = 3_600_000;

describe("web health", () => {
  it("starts off, because nothing has been checked", () => {
    const health = createWebHealth({ check: async () => ({ ok: true, problems: [] }) });
    expect(health.status()).toMatchObject({ enabled: false });
  });

  it("turns on after a passing test and off after a failing one, with the reason", async () => {
    let result = { ok: true, problems: [] as string[] };
    const health = createWebHealth({ check: async () => result });
    await health.refresh();
    expect(health.status().enabled).toBe(true);
    result = { ok: false, problems: ["The browser could open http://10.0.0.1/"] };
    await health.refresh();
    expect(health.status()).toMatchObject({ enabled: false, problems: ["The browser could open http://10.0.0.1/"] });
  });

  it("treats a test that crashes as a failure", async () => {
    const health = createWebHealth({ check: async () => { throw new Error("boom"); } });
    await health.refresh();
    expect(health.status()).toMatchObject({ enabled: false });
    expect(health.status().problems[0]).toMatch(/could not run/i);
  });

  it("runs the test again only when it is old enough", async () => {
    let now = 0;
    let runs = 0;
    const health = createWebHealth({ check: async () => (runs++, { ok: true, problems: [] }), now: () => now, everyMs: 6 * HOUR });
    await health.tick();
    now += HOUR;
    await health.tick();
    expect(runs).toBe(1);
    now += 6 * HOUR;
    await health.tick();
    expect(runs).toBe(2);
  });

  it("tells the listener when the state changes, and only then", async () => {
    const changes: boolean[] = [];
    const health = createWebHealth({ check: async () => ({ ok: true, problems: [] }), onChange: (s) => changes.push(s.enabled) });
    await health.refresh();
    await health.refresh();
    expect(changes).toEqual([true]);
  });
});
