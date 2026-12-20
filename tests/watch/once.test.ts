import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { evaluate, extractPath } from "../../src/watch/evaluate.ts";
import { createWatchRunner } from "../../src/watch/runner.ts";
import { checkWatch, createWatchStore, type NewWatch } from "../../src/watch/store.ts";

const WATCH: NewWatch = { name: "monero up", target: { connector: "docker", op: "list_containers", params: {} }, path: "name=monero-node.health", condition: { kind: "eq", value: "healthy" }, everyMinutes: 1, once: true };

const rig = (answers: unknown[]) => {
  let now = Date.parse("2026-12-20T10:00:00Z");
  const store = createWatchStore(join(mkdtempSync(join(tmpdir(), "once-")), "watches.json"), { now: () => now });
  const told: string[] = [];
  let next = 0;
  const runner = createWatchRunner({
    store, now: () => now, maxReadsPerDay: 500, notify: async (t) => void told.push(t),
    read: async () => {
      const data = answers[Math.min(next++, answers.length - 1)];
      return data === "down" ? { ok: false, error: "unreachable" } : { ok: true, data, tainted: false };
    },
  });
  const run = async (minutes: number) => {
    for (let i = 0; i < minutes; i++) { await runner.tick(); now += 60_000; }
  };
  store.add(WATCH);
  return { store, told, run };
};
const monero = (health: string) => [{ name: "other", health: "none" }, { name: "monero-node", health }];

describe("a watch that tells once", () => {
  it("checks every minute, waits through the restart, says it once and is gone", async () => {
    const { store, told, run } = rig(["down", "down", "down", [{ name: "other", health: "none" }], monero("starting"), monero("healthy")]);
    await run(8);
    expect(told).toEqual([expect.stringContaining('"monero up": the condition is met (healthy)')]);
    expect(store.list()).toEqual([]);
  });

  it("gives up after two hours and says so", async () => {
    const { store, told, run } = rig([monero("starting")]);
    await run(125);
    expect(told).toEqual([expect.stringContaining("gave up")]);
    expect(store.list()).toEqual([]);
  });

  it("is the only kind that may check more often than every 15 minutes, and never a web page", () => {
    expect(checkWatch(WATCH)).toBeUndefined();
    expect(checkWatch({ ...WATCH, once: false })).toContain("15 minutes");
    expect(checkWatch({ ...WATCH, target: { web: "x" }, path: "", condition: { kind: "eq", value: "yes" } })).toBeDefined();
  });
});

describe("conditions and paths", () => {
  it("looks for words inside a text, ignoring case", () => {
    const contains = { kind: "contains", value: "Healthy)" } as const;
    expect(evaluate(contains, "Up 1 minute (healthy)", undefined).met).toBe(true);
    expect(evaluate(contains, "Up 1 minute (health: starting)", undefined).met).toBe(false);
    expect(evaluate(contains, 5, undefined).met).toBe(false);
    expect(checkWatch({ ...WATCH, condition: { kind: "contains", value: "" } })).toBeDefined();
  });

  it("finds an item of a list by one of its fields, wherever it moved to", () => {
    expect(extractPath(monero("healthy"), "name=monero-node.health")).toBe("healthy");
    expect(extractPath(monero("healthy"), "name=nothing.health")).toBeUndefined();
    expect(extractPath({ "name=x": 1 }, "name=x")).toBeUndefined();
  });
});
