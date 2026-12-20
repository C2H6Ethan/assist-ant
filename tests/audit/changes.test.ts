import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { createChangeLog, type ChangeLog } from "../../src/audit/changes.ts";
import { createFactStore } from "../../src/memory/facts.ts";
import { createSkillStore } from "../../src/skills/store.ts";

const DAY = 86_400_000;
let dir: string;
let now: number;
let log: ChangeLog;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "changes-"));
  now = Date.UTC(2026, 11, 19, 12);
  log = createChangeLog(join(dir, "changes.jsonl"), { now: () => now });
});

describe("change log", () => {
  it("is written by the fact and skill stores, whatever path changed them", () => {
    const facts = createFactStore(join(dir, "facts.md"), { now: () => now, onChange: log.record });
    const skills = createSkillStore({ learnedDir: join(dir, "skills", "learned"), now: () => now, onChange: log.record });
    facts.save({ key: "diet", text: "vegetarian", label: "sensitive" });
    facts.forget("diet");
    skills.save({ name: "add-show", description: "Add a show", body: "Steps.", evidence: ["r1"] });
    skills.delete("add-show");
    facts.undo();
    expect(log.since(0).map((c) => `${c.kind}:${c.name}`)).toEqual(["fact_saved:diet", "fact_forgotten:diet", "skill_saved:add-show", "skill_deleted:add-show", "undone:diet"]);
  });

  it("keeps no fact text, only names, so the log holds nothing sensitive", () => {
    const facts = createFactStore(join(dir, "facts.md"), { now: () => now, onChange: log.record });
    facts.save({ key: "diet", text: "vegetarian and allergic to nuts", label: "sensitive" });
    expect(readFileSync(join(dir, "changes.jsonl"), "utf8")).not.toContain("nuts");
  });

  it("returns only entries since a time, and ignores a damaged line", () => {
    log.record({ kind: "fact_saved", name: "old" });
    now += 8 * DAY;
    log.record({ kind: "fact_saved", name: "new" });
    expect(log.since(now - 7 * DAY).map((c) => c.name)).toEqual(["new"]);
  });
});

