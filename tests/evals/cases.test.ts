import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadCases } from "../../evals/web/cases.ts";

const file = (cases: unknown) => {
  const path = join(mkdtempSync(join(tmpdir(), "cases-")), "q.json");
  writeFileSync(path, JSON.stringify(cases));
  return path;
};

describe("eval questions", () => {
  it("reads the shared questions and adds the owner's own when that file exists", () => {
    const shared = file([{ id: "a", kind: "price", question: "What does X cost?", checks: ["gives a price"] }]);
    const own = file([{ id: "b", kind: "travel", question: "Next train?", checks: ["gives a time"] }]);
    expect(loadCases([shared, own, "/nowhere/q.json"]).map((c) => c.id)).toEqual(["a", "b"]);
  });

  it("refuses two questions with the same id, because their results would be mixed up", () => {
    const one = { id: "a", kind: "price", question: "?", checks: ["x"] };
    expect(() => loadCases([file([one, one])])).toThrow(/twice/);
  });

  it("refuses a question with nothing to check", () => {
    expect(() => loadCases([file([{ id: "a", kind: "price", question: "?", checks: [] }])])).toThrow();
  });

  it("the shared questions load, cover many kinds and include ones with no answer", () => {
    const cases = loadCases([new URL("../../evals/web/questions.json", import.meta.url).pathname]);
    expect(cases.length).toBeGreaterThanOrEqual(20);
    expect(new Set(cases.map((c) => c.kind)).size).toBeGreaterThanOrEqual(8);
    expect(cases.filter((c) => c.kind === "no-answer").length).toBeGreaterThanOrEqual(2);
  });
});
