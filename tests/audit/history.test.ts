import { describe, expect, it } from "vitest";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildChanges, lastAuditLines } from "../../src/audit/history.ts";

const line = (o: object) => JSON.stringify(o);
const T = (iso: string) => Date.parse(iso);

describe("history of changes", () => {
  it("says a restore was approved on the Dashboard", () => {
    const [entry] = buildChanges({ auditLines: [line({ time: "2026-12-19T18:42:00Z", kind: "action", op: "backup:restore", outcome: "ok", detail: { summary: "restore the backup", origin: "dashboard", message: "Done: restore the backup." } })], memoryChanges: [], limit: 10 });
    expect(entry?.how).toBe("You approved it on the Dashboard");
  });

  it("turns finished actions into plain sentences with how the owner agreed, newest first", () => {
    const changes = buildChanges({
      auditLines: [
        line({ time: "2026-12-18T21:10:00Z", kind: "action", op: "sonarr.add_series", outcome: "ok", detail: { summary: "add Slow Horses", origin: "voice", message: "Done: add Slow Horses." } }),
        line({ time: "2026-12-19T18:42:00Z", kind: "action", op: "docker.restart", outcome: "failed", detail: { summary: "restart the media apps", origin: "telegram" } }),
      ],
      memoryChanges: [],
      limit: 10,
    });
    expect(changes).toEqual([
      { at: T("2026-12-19T18:42:00Z"), text: "Did not work: restart the media apps", how: "You said yes on Telegram" },
      { at: T("2026-12-18T21:10:00Z"), text: "Done: add Slow Horses", how: "You said yes by voice" },
    ]);
  });

  it("lists actions that were not done, with the reason in plain words", () => {
    const changes = buildChanges({
      auditLines: [
        line({ time: "2026-12-18T21:02:00Z", kind: "action", op: "docker.restart", outcome: "expired", detail: { summary: "restart the media apps" } }),
        line({ time: "2026-12-18T21:03:00Z", kind: "action", op: "x", outcome: "cancelled", detail: { summary: "delete a" } }),
        line({ time: "2026-12-18T21:04:00Z", kind: "action", op: "x", outcome: "denied", detail: { summary: "delete b" } }),
      ],
      memoryChanges: [],
      limit: 10,
    });
    expect(changes.map((c) => [c.text, c.how])).toEqual([
      ["Cancelled: delete b", "You refused it on the Dashboard"],
      ["Cancelled: delete a", "You did not confirm it"],
      ["Cancelled: restart the media apps", "Time ran out before you answered"],
    ]);
  });

  it("leaves out proposals and starts, and anything that is not an action", () => {
    const changes = buildChanges({
      auditLines: [
        line({ time: "2026-12-19T10:00:00Z", kind: "action", op: "x", outcome: "proposed", detail: { summary: "do x" } }),
        line({ time: "2026-12-19T10:00:01Z", kind: "action", op: "x", outcome: "started", detail: { summary: "do x" } }),
        line({ time: "2026-12-19T10:00:02Z", kind: "tool_call", outcome: "ok" }),
        "not json at all",
      ],
      memoryChanges: [],
      limit: 10,
    });
    expect(changes).toEqual([]);
  });

  it("adds what the assistant remembered and learned, and merges by time", () => {
    const changes = buildChanges({
      auditLines: [line({ time: "2026-12-19T09:00:00Z", kind: "action", op: "x", outcome: "ok", detail: { summary: "do x", origin: "telegram" } })],
      memoryChanges: [
        { at: "2026-12-19T10:00:00Z", kind: "fact_saved", name: "delivery_area" },
        { at: "2026-12-19T08:00:00Z", kind: "skill_saved", name: "adding-shows" },
        { at: "2026-12-19T11:00:00Z", kind: "fact_forgotten", name: "show_quality" },
      ],
      limit: 10,
    });
    expect(changes.map((c) => c.text)).toEqual(["Forgot: show quality", "Remembered: delivery area", "Done: do x", "Learned a skill: adding-shows"]);
  });

  it("keeps only the newest entries up to the limit", () => {
    const memoryChanges = Array.from({ length: 5 }, (_, i) => ({ at: `2026-12-1${i}T10:00:00Z`, kind: "fact_saved" as const, name: `f${i}` }));
    expect(buildChanges({ auditLines: [], memoryChanges, limit: 2 })).toHaveLength(2);
  });
});

describe("reading the audit file", () => {
  it("gives the last lines, skipping blanks, and nothing for a file that does not exist", () => {
    const file = join(mkdtempSync(join(tmpdir(), "hist-")), "audit.jsonl");
    expect(lastAuditLines(file, 5)).toEqual([]);
    writeFileSync(file, "a\nb\n\nc\nd\n");
    expect(lastAuditLines(file, 3)).toEqual(["b", "c", "d"]);
  });
});
