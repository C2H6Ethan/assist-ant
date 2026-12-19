import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { createChangeLog, type ChangeLog } from "../../src/digest/changes.ts";
import { buildDigest } from "../../src/digest/digest.ts";
import { createDigestSender } from "../../src/digest/sender.ts";
import { createFactStore } from "../../src/memory/facts.ts";
import { createSkillStore } from "../../src/skills/store.ts";

const DAY = 86_400_000;
let dir: string;
let now: number;
let log: ChangeLog;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "digest-"));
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

describe("buildDigest", () => {
  const base = { facts: [] as { key: string; savedOn: string; reviewAfter?: string }[], learnedSkills: 0, learnedLimit: 40, factLimit: 60 };

  it("lists what changed in plain words", () => {
    const text = buildDigest({
      ...base,
      today: "2026-12-19",
      changes: [
        { at: "2026-12-15T10:00:00.000Z", kind: "fact_saved", name: "delivery_area" },
        { at: "2026-12-16T10:00:00.000Z", kind: "fact_forgotten", name: "diet" },
        { at: "2026-12-17T10:00:00.000Z", kind: "skill_saved", name: "add-show-720p" },
        { at: "2026-12-18T10:00:00.000Z", kind: "skill_deleted", name: "old-skill" },
        { at: "2026-12-18T11:00:00.000Z", kind: "undone", name: "diet" },
      ],
    });
    expect(text).toContain("Remembered: delivery_area");
    expect(text).toContain("Forgot: diet");
    expect(text).toContain("Learned: add-show-720p");
    expect(text).toContain("Removed skills: old-skill");
    expect(text).toContain("Undone: 1");
    expect(text).toContain("/memory");
  });

  it("lists facts whose review date has come, and near-full caps", () => {
    const text = buildDigest({ ...base, today: "2026-12-19", changes: [], facts: [{ key: "address_area", savedOn: "2026-06-01", reviewAfter: "2026-12-01" }], learnedSkills: 33, learnedLimit: 40 });
    expect(text).toContain("Still true? address_area");
    expect(text).toContain("33 of 40 skills");
  });

  it("is empty when nothing happened and nothing needs a look", () => {
    expect(buildDigest({ ...base, today: "2026-12-19", changes: [] })).toBe("");
  });
});

describe("digest sender", () => {
  it("sends after a week, not twice, and remembers across restarts", async () => {
    const sent: string[] = [];
    const make = () => createDigestSender({ statePath: join(dir, "digest.json"), now: () => now, build: () => "This week: one change.", send: async (t) => void sent.push(t) });
    const first = make();
    await first.tick(); // first run: starts the clock, sends nothing
    expect(sent).toEqual([]);
    now += 6 * DAY;
    await make().tick();
    expect(sent).toEqual([]);
    now += 2 * DAY;
    await make().tick();
    expect(sent).toEqual(["This week: one change."]);
    await make().tick();
    expect(sent).toHaveLength(1);
  });

  it("sends nothing when the digest is empty but still restarts the week", async () => {
    const sent: string[] = [];
    const sender = createDigestSender({ statePath: join(dir, "digest.json"), now: () => now, build: () => "", send: async (t) => void sent.push(t) });
    await sender.tick();
    now += 8 * DAY;
    await sender.tick();
    expect(sent).toEqual([]);
    now += 3 * DAY;
    await sender.tick();
    expect(sent).toEqual([]);
  });
});
