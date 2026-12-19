import { describe, expect, it } from "vitest";
import { createUndoLast, type Undoable } from "../../src/memory/undo.ts";

const fake = (name: string, at: number | undefined, log: string[]): Undoable => ({
  lastChangeAt: () => at,
  peek: () => (at === undefined ? undefined : `undo ${name}`),
  undo: () => (log.push(name), { ok: true, summary: name }),
});

describe("createUndoLast", () => {
  it("undoes the store that changed last, and peek says the same", () => {
    const log: string[] = [];
    const undo = createUndoLast([fake("facts", 100, log), fake("skills", 200, log)]);
    expect(undo.peek()).toBe("undo skills");
    expect(undo.undo()).toEqual({ ok: true, summary: "skills" });
    expect(log).toEqual(["skills"]);
  });
  it("breaks a tie in favour of the store listed last", () => {
    expect(createUndoLast([fake("facts", 100, []), fake("skills", 100, [])]).peek()).toBe("undo skills");
  });
  it("says there is nothing to undo when no store changed", () => {
    const undo = createUndoLast([fake("facts", undefined, [])]);
    expect(undo.undo()).toEqual({ ok: false, error: "nothing to undo" });
    expect(undo.peek()).toBeUndefined();
  });
});
