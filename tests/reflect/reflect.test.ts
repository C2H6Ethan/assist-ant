import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import type { AgentRunner } from "../../src/core/agent-runner.ts";
import { createAuditLog } from "../../src/audit/log.ts";
import { createDayLog, type DayLog } from "../../src/reflect/day-log.ts";
import { buildReflectionInput } from "../../src/reflect/input.ts";
import { createNightlyJob } from "../../src/reflect/nightly.ts";
import { createReflection } from "../../src/reflect/reflection.ts";
import { createSkillStore, type SkillStore } from "../../src/skills/store.ts";

const HOUR = 3_600_000;
let dir: string;
let now: number;
let day: DayLog;
let skills: SkillStore;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "reflect-"));
  now = new Date(2026, 11, 19, 3, 30).getTime();
  day = createDayLog(join(dir, "daylog.jsonl"), { now: () => now });
  skills = createSkillStore({ learnedDir: join(dir, "skills", "learned"), now: () => now });
});

describe("day log", () => {
  it("gives each entry an id and returns the entries of a window", () => {
    const a = day.record({ kind: "owner", text: "add shows in 720p" });
    now += 30 * HOUR;
    const b = day.record({ kind: "read", text: "sonarr.list_profiles -> 720p" });
    expect(a).not.toBe(b);
    expect(day.since(now - 24 * HOUR).map((e) => e.id)).toEqual([b]);
  });

  it("caps each entry and refuses entries that look like secrets", () => {
    day.record({ kind: "owner", text: "x".repeat(2000) });
    expect(day.since(0)[0]?.text.length).toBeLessThanOrEqual(500);
    expect(day.record({ kind: "owner", text: "my key is sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789" })).toBeUndefined();
  });
});

describe("input builder", () => {
  it("shows owner words and read data, names untrusted reads without their text, and never model replies", () => {
    day.record({ kind: "owner", text: "add Foo in 720p" });
    day.record({ kind: "read", text: "sonarr.list_profiles -> [720p, 1080p]" });
    day.record({ kind: "read_untrusted", text: "sonarr.lookup_series (outside text left out)" });
    const text = buildReflectionInput({ entries: day.since(0), skillIndex: '- add-show: "Add a show"' });
    expect(text).toContain("add Foo in 720p");
    expect(text).toContain("[720p, 1080p]");
    expect(text).toContain("outside text left out");
    expect(text).toContain('- add-show: "Add a show"');
  });
});

describe("reflection tools", () => {
  const setup = () => {
    const owner = day.record({ kind: "owner", text: "always add shows in 720p" })!;
    const read = day.record({ kind: "read", text: "sonarr.list_profiles -> 720p" })!;
    const untrusted = day.record({ kind: "read_untrusted", text: "sonarr.lookup_series (outside text left out)" })!;
    const reflection = createReflection({ skills, day, audit: createAuditLog(join(dir, "audit.jsonl")), now: () => now, maxChanges: 5 });
    return { owner, read, untrusted, reflection, tools: Object.fromEntries(reflection.tools.map((t) => [t.name, t])) };
  };
  const skill = (evidence: string[], name = "add-show-720p") => ({ name, description: "Add a show in 720p", body: "Pick the 720p profile.", evidence });

  it("saves a skill citing entries of the window", async () => {
    const { tools, owner, read, reflection } = setup();
    reflection.begin(now - 24 * HOUR);
    expect((await tools["reflect_save_skill"]!.handler(skill([owner, read]))).isError).toBe(false);
    expect(skills.list()).toHaveLength(1);
  });

  it.each([
    ["an unknown id", () => ["e999"]],
    ["an untrusted entry", (s: { untrusted: string }) => [s.untrusted]],
    ["no evidence", () => []],
  ])("refuses %s", async (_name, evidence) => {
    const s = setup();
    s.reflection.begin(now - 24 * HOUR);
    const out = await s.tools["reflect_save_skill"]!.handler(skill((evidence as (x: typeof s) => string[])(s)));
    expect(out.isError).toBe(true);
    expect(skills.list()).toEqual([]);
  });

  it("refuses an entry outside the window", async () => {
    const s = setup();
    s.reflection.begin(now + HOUR); // the window starts after the entries
    expect((await s.tools["reflect_save_skill"]!.handler(skill([s.owner]))).isError).toBe(true);
  });

  it("refuses a sixth change in one run", async () => {
    const s = setup();
    s.reflection.begin(now - 24 * HOUR);
    for (let i = 0; i < 5; i++) expect((await s.tools["reflect_save_skill"]!.handler(skill([s.owner], `skill-${i}`))).isError).toBe(false);
    expect((await s.tools["reflect_save_skill"]!.handler(skill([s.owner], "skill-5"))).isError).toBe(true);
  });

  it("can delete a learned skill, but offers no memory, authored or config tool", async () => {
    const s = setup();
    s.reflection.begin(now - 24 * HOUR);
    await s.tools["reflect_save_skill"]!.handler(skill([s.owner]));
    expect((await s.tools["reflect_delete_skill"]!.handler({ name: "add-show-720p", evidence: [s.owner, s.read] })).isError).toBe(false);
    expect(Object.keys(s.tools).sort()).toEqual(["reflect_delete_skill", "reflect_save_skill"]);
  });

  it("refuses a change that cites only read results, with no owner entry", async () => {
    const s = setup();
    s.reflection.begin(now - 24 * HOUR);
    expect((await s.tools["reflect_save_skill"]!.handler(skill([s.read]))).isError).toBe(true);
    expect(skills.list()).toEqual([]);
  });

  it("refuses outside a run", async () => {
    const s = setup();
    expect((await s.tools["reflect_save_skill"]!.handler(skill([s.owner]))).isError).toBe(true);
  });
});

describe("running a reflection", () => {
  const fakeRunner = (log: string[], hold?: Promise<void>): AgentRunner => ({
    async run(req) {
      log.push(req.prompt);
      if (hold) await Promise.race([hold, new Promise((r) => req.signal.addEventListener("abort", () => r(undefined)))]);
      return { text: "ok", sessionId: "s" };
    },
  });

  it("keeps what it learned before being stopped, and refuses changes after", async () => {
    const owner = day.record({ kind: "owner", text: "always add shows in 720p" })!;
    const reflection = createReflection({ skills, day, audit: createAuditLog(join(dir, "a.jsonl")), now: () => now, maxChanges: 5 });
    const save = reflection.tools[0]!;
    const controller = new AbortController();
    const runner: AgentRunner = {
      async run() {
        const first = await save.handler({ name: "add-show-720p", description: "Add a show in 720p", body: "Pick 720p.", evidence: [owner] });
        controller.abort();
        const second = await save.handler({ name: "other-skill", description: "Other", body: "Other.", evidence: [owner] });
        expect(first.isError).toBe(false);
        expect(second.isError).toBe(true);
        return { text: "ok", sessionId: "s" };
      },
    };
    expect(await reflection.run(runner, controller.signal)).toBe("aborted");
    expect(skills.list().map((s) => s.name)).toEqual(["add-show-720p"]);
  });

  it("learns nothing from what was said before the owner last removed something", async () => {
    day.record({ kind: "owner", text: "always add shows in 720p" });
    const prompts: string[] = [];
    const reflection = createReflection({ skills, day, audit: createAuditLog(join(dir, "a.jsonl")), now: () => now, maxChanges: 5, notBefore: () => now + 1 });
    expect(await reflection.run({ run: async (req) => (prompts.push(req.prompt), { text: "ok", sessionId: "s" }) }, new AbortController().signal)).toBe("skipped");
    expect(prompts).toEqual([]);
  });

  it("skips when the day had nothing to learn from", async () => {
    const prompts: string[] = [];
    const reflection = createReflection({ skills, day, audit: createAuditLog(join(dir, "a.jsonl")), now: () => now, maxChanges: 5 });
    expect(await reflection.run(fakeRunner(prompts), new AbortController().signal)).toBe("skipped");
    expect(prompts).toEqual([]);
  });

  it("runs the model on the built input and ends the run window", async () => {
    day.record({ kind: "owner", text: "always add shows in 720p" });
    const prompts: string[] = [];
    const reflection = createReflection({ skills, day, audit: createAuditLog(join(dir, "a.jsonl")), now: () => now, maxChanges: 5 });
    expect(await reflection.run(fakeRunner(prompts), new AbortController().signal)).toBe("done");
    expect(prompts[0]).toContain("always add shows in 720p");
  });
});

describe("nightly job", () => {
  const make = (over: { idle?: () => boolean; time?: string } = {}) => {
    const runs: string[] = [];
    let controller: AbortController | undefined;
    const job = createNightlyJob({
      statePath: join(dir, "nightly.json"),
      now: () => now,
      time: over.time ?? "03:00",
      isIdle: over.idle ?? (() => true),
      run: async (signal) => {
        controller = new AbortController();
        signal.addEventListener("abort", () => controller?.abort());
        runs.push("ran");
      },
    });
    return { job, runs };
  };

  it("runs once a day, at or after the hour, when idle", async () => {
    const { job, runs } = make();
    await job.tick();
    await job.tick();
    expect(runs).toEqual(["ran"]);
    now += 24 * HOUR;
    await job.tick();
    expect(runs).toHaveLength(2);
  });

  it("waits for the hour and for idle", async () => {
    now = new Date(2026, 11, 19, 1, 0).getTime();
    const early = make();
    await early.job.tick();
    expect(early.runs).toEqual([]);
    now = new Date(2026, 11, 19, 4, 0).getTime();
    const busy = make({ idle: () => false });
    await busy.job.tick();
    expect(busy.runs).toEqual([]);
  });

  it("abort() stops a running job", async () => {
    let seen: AbortSignal | undefined;
    const job = createNightlyJob({ statePath: join(dir, "n2.json"), now: () => now, time: "03:00", isIdle: () => true, run: (signal) => ((seen = signal), new Promise((r) => signal.addEventListener("abort", () => r()))) });
    const running = job.tick();
    job.abort();
    await running;
    expect(seen?.aborted).toBe(true);
  });
});
