import { describe, expect, it } from "vitest";
import { createWrapUp } from "../../src/web/wrap-up.ts";

describe("wrap-up note for a long web search", () => {
  const make = (now: { t: number }) => createWrapUp({ afterSteps: 3, afterMs: 1000, now: () => now.t });

  it("says nothing while there are steps and time left", () => {
    const now = { t: 0 };
    const next = make(now);
    expect(next()).toBeUndefined();
    expect(next()).toBeUndefined();
  });

  it("tells the search to answer now once the steps it may use are nearly gone", () => {
    const next = make({ t: 0 });
    next();
    next();
    expect(next()).toMatch(/answer now/i);
  });

  it("tells it to answer when time is nearly out, even after few steps", () => {
    const now = { t: 0 };
    const next = make(now);
    now.t = 1000;
    expect(next()).toMatch(/answer now/i);
  });

  it("asks for what was found, what was not checked, and no more searching", () => {
    const now = { t: 0 };
    const next = make(now);
    now.t = 5000;
    const note = next()!;
    expect(note).toMatch(/not checked|could not check/i);
    expect(note).toMatch(/do not search/i);
  });
});
