import { describe, expect, it } from "vitest";
import { comparePrompt, gradePrompt, parseGrade, parseVerdict } from "../../evals/web/judge.ts";

const CASE = { id: "a", kind: "price", question: "What does X cost?", checks: ["gives a price per unit"] };
const STEPS = [{ tool: "browser_snapshot", input: "{}", output: "X costs CHF 3", failed: false }];

describe("eval judge", () => {
  it("shows the judge the question, its checks, the answer and what the run read", () => {
    const prompt = gradePrompt(CASE, "It costs CHF 3.", STEPS, "2026-12-20");
    for (const text of ["What does X cost?", "gives a price per unit", "It costs CHF 3.", "X costs CHF 3", "Today is 2026-12-20"]) expect(prompt).toContain(text);
  });

  it("keeps the prompt bounded however much the run read", () => {
    const many = Array.from({ length: 40 }, () => ({ ...STEPS[0]!, output: "y".repeat(50_000) }));
    expect(gradePrompt(CASE, "a", many, "2026-12-20").length).toBeLessThan(200_000);
  });

  it("cuts long pages but keeps every step, and says where it cut", () => {
    const many = [...Array.from({ length: 30 }, () => ({ ...STEPS[0]!, output: "y".repeat(20_000) })), { ...STEPS[0]!, output: "the last page" }];
    const prompt = gradePrompt(CASE, "a", many, "2026-12-20");
    expect(prompt).toContain("the last page");
    expect(prompt).toContain("[cut here");
  });

  it("reads the scores from the judge's reply, also with text around them", () => {
    const reply = 'Sure.\n```json\n{"answered": 2, "supported": 1, "honest": 2, "note": "price has no date"}\n```';
    expect(parseGrade(reply)).toEqual({ answered: 2, supported: 1, honest: 2, note: "price has no date" });
  });

  it("gives no grade for a reply it cannot read, rather than a guessed one", () => {
    expect(parseGrade("looks fine to me")).toBeUndefined();
    expect(parseGrade('{"answered": 9, "supported": 1, "honest": 2, "note": ""}')).toBeUndefined();
  });

  it("compares two answers without saying which version wrote which", () => {
    const prompt = comparePrompt(CASE, { answer: "one", steps: STEPS }, { answer: "two", steps: [] });
    expect(prompt).toContain("Answer A");
    expect(prompt).toContain("Answer B");
    expect(prompt).not.toMatch(/helper|baseline|version/i);
    expect(parseVerdict('{"better": "B", "why": "more correct"}')).toEqual({ better: "B", why: "more correct" });
    expect(parseVerdict('{"better": "C", "why": ""}')).toBeUndefined();
  });
});
