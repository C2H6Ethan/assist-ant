import { describe, expect, it } from "vitest";
import { isAboutTheQuestion, summarize, type RunRecord } from "../../evals/web/report.ts";

const run = (over: Partial<RunRecord>): RunRecord => ({ id: "a", kind: "price", answer: "x", seconds: 10, turns: 4, costUsd: 0.1, endedBy: "success", steps: [], ...over });

describe("eval report", () => {
  it("saves a run that took too many steps as a result, but not one that failed on the login, plan or service", () => {
    expect(isAboutTheQuestion("too_big")).toBe(true);
    for (const other of ["usage_limit", "not_connected", "busy", "account", "other"]) expect(isAboutTheQuestion(other), other).toBe(false);
  });

  it("counts a run as good only when it answered all of it, is backed by what it read and hid nothing", () => {
    const out = summarize([
      run({ grade: { answered: 2, supported: 2, honest: 2, note: "" } }),
      run({ id: "b", seconds: 30, costUsd: 0.3, grade: { answered: 2, supported: 0, honest: 2, note: "made up" } }),
      run({ id: "c", endedBy: "cut off", answer: "" }),
      run({ id: "d", seconds: 10, costUsd: 0, grade: { answered: 1, supported: 2, honest: 2, note: "half of it" } }),
    ]);
    expect(out).toMatchObject({ runs: 4, good: 1, ungraded: 1, medianSeconds: 10, totalCostUsd: 0.5, endedBy: { success: 3, "cut off": 1 } });
  });
});
