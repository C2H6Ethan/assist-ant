import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createAutoBackup, createAutoBackupSwitch } from "../../src/backup/auto-backup.ts";
import { createBackupStore } from "../../src/backup/store.ts";

const DAY = 86_400_000;

const rig = (enabled = true) => {
  const dir = mkdtempSync(join(tmpdir(), "auto-"));
  writeFileSync(join(dir, "facts.md"), "- a | normal | 2026-12-01 | x\n");
  let time = Date.parse("2026-12-01T03:00:00Z");
  const store = createBackupStore({ dataDir: dir, now: () => time, timeZone: "UTC" });
  const failures: string[] = [];
  const toggle = createAutoBackupSwitch(join(dir, "auto-backup.json"));
  toggle.set(enabled);
  const job = createAutoBackup({ store, isOn: toggle.isOn, statePath: join(dir, "auto-backup-state.json"), now: () => time, onFailure: (m) => failures.push(m) });
  return { dir, store, job, toggle, failures, advance: (ms: number) => void (time += ms) };
};

describe("weekly automatic backup", () => {
  it("makes the first backup on the first tick, and then waits a week", async () => {
    const { job, store, advance } = rig();
    await job.tick();
    await job.tick();
    expect(store.list()).toHaveLength(1);
    advance(6 * DAY);
    await job.tick();
    expect(store.list()).toHaveLength(1);
    advance(DAY);
    await job.tick();
    expect(store.list()).toHaveLength(2);
  });

  it("does nothing while switched off, and starts when switched on", async () => {
    const { job, store, toggle } = rig(false);
    await job.tick();
    expect(store.list()).toEqual([]);
    toggle.set(true);
    await job.tick();
    expect(store.list()).toHaveLength(1);
  });

  it("names automatic backups so they can be told apart, and marks them in the list", async () => {
    const { job, store } = rig();
    await job.tick();
    expect(store.list()[0]).toMatchObject({ name: "assistant-2026-12-01-auto.backup", auto: true });
    expect(store.create().name).toBe("assistant-2026-12-01.backup");
    expect(store.list().find((b) => b.name === "assistant-2026-12-01.backup")?.auto).toBe(false);
  });

  it("keeps the newest 8 automatic backups and never removes one the owner made", async () => {
    const { job, store, advance } = rig();
    const mine = store.create().name;
    for (let week = 0; week < 11; week++) {
      await job.tick();
      advance(7 * DAY);
    }
    const names = store.list().map((b) => b.name);
    expect(names.filter((n) => n.includes("-auto"))).toHaveLength(8);
    expect(names).toContain(mine);
    expect(names).not.toContain("assistant-2026-12-01-auto.backup"); // the oldest automatic one went
  });

  it("a failed backup is reported, not thrown, and tried again the next day, not every minute", async () => {
    const { job, store, failures, advance, dir } = rig();
    for (let i = 0; i < 60; i++) store.create(); // the folder is full
    await job.tick();
    expect(failures).toHaveLength(1);
    await job.tick();
    expect(failures).toHaveLength(1);
    advance(DAY);
    await job.tick();
    expect(failures).toHaveLength(2); // retried the next day
    expect(dir).toBeTruthy();
  });

  it("an automatic backup still works when the owner's own backups fill the folder up to the last places", async () => {
    const { job, store, advance } = rig();
    for (let week = 0; week < 8; week++) {
      await job.tick();
      advance(7 * DAY);
    }
    for (let i = 0; i < 52; i++) store.create();
    await job.tick(); // 8 automatic + 52 own = 60: the oldest automatic one makes room
    expect(store.list().filter((b) => b.auto)).toHaveLength(8);
    expect(store.list()).toHaveLength(60);
  });

  it("tells when a backup was made", async () => {
    const dir = mkdtempSync(join(tmpdir(), "auto-ok-"));
    const made: string[] = [];
    const job = createAutoBackup({ store: { create: () => ({ name: "assistant-x-auto.backup", bytes: 1 }) }, isOn: () => true, statePath: join(dir, "s.json"), now: () => 1_000_000_000, onFailure: () => {}, onSuccess: (n) => made.push(n) });
    await job.tick();
    expect(made).toEqual(["assistant-x-auto.backup"]);
  });

  it("the switch is on until the owner turns it off, and stays as set", () => {
    const dir = mkdtempSync(join(tmpdir(), "auto-sw-"));
    const path = join(dir, "x.json");
    expect(createAutoBackupSwitch(path).isOn()).toBe(true);
    createAutoBackupSwitch(path).set(false);
    expect(createAutoBackupSwitch(path).isOn()).toBe(false);
    writeFileSync(path, "{broken");
    expect(createAutoBackupSwitch(path).isOn()).toBe(true);
  });
});
