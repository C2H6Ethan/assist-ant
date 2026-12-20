import { describe, expect, it } from "vitest";
import { isAboutTheQuestion, pairs, summarize, winner, type RunRecord } from "../../evals/web/report.ts";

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

describe("comparing two runs", () => {
  it("pairs the questions both runs have, and shows each pair in an order the judge cannot guess from", () => {
    const made = pairs([run({ id: "a" }), run({ id: "b" }), run({ id: "c" })], [run({ id: "b" }), run({ id: "a" })], () => 0.9);
    expect(made.map((p) => [p.id, p.swapped])).toEqual([["a", false], ["b", false]]);
    expect(pairs([run({ id: "a" })], [run({ id: "a" })], () => 0.1)[0]?.swapped).toBe(true);
  });

  it("names the run that won, whichever side it was shown on", () => {
    expect(winner("A", false)).toBe("first");
    expect(winner("A", true)).toBe("second");
    expect(winner("B", true)).toBe("first");
    expect(winner("same", true)).toBe("same");
  });
});
