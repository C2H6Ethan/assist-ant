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
