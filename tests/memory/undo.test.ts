import { describe, expect, it } from "vitest";
import { createUndoLast, type Undoable } from "../../src/memory/undo.ts";

const fake = (name: string, at: number | undefined, log: string[]): Undoable => ({
  lastChangeAt: () => at,
  undo: () => (log.push(name), { ok: true, summary: name }),
});

describe("createUndoLast", () => {
  it("undoes the store that changed last", () => {
    const log: string[] = [];
    expect(createUndoLast([fake("facts", 100, log), fake("skills", 200, log)])()).toEqual({ ok: true, summary: "skills" });
    expect(log).toEqual(["skills"]);
  });
  it("says there is nothing to undo when no store changed", () => {
    expect(createUndoLast([fake("facts", undefined, [])])()).toEqual({ ok: false, error: "nothing to undo" });
  });
});
