import { mkdirSync, readFileSync, symlinkSync, mkdtempSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createBackupStore } from "../../src/backup/store.ts";
import { restoreBackup } from "../../src/backup/backup.ts";

const setup = (nowIso = "2026-12-19T10:00:00Z") => {
  const dataDir = mkdtempSync(join(tmpdir(), "bk-"));
  writeFileSync(join(dataDir, "facts.md"), "- delivery_area | sensitive | 2026-12-01 | Kreis 4\n");
  let now = Date.parse(nowIso);
  const store = createBackupStore({ dataDir, now: () => now, timeZone: "Europe/Zurich" });
  return { dataDir, store, advance: (ms: number) => void (now += ms) };
};

describe("backup store", () => {
  it("starts empty", () => {
    expect(setup().store.list()).toEqual([]);
  });

  it("makes a backup named by day, and the file can be restored", () => {
    const { dataDir, store } = setup();
    const made = store.create();
    expect(made.name).toBe("assistant-2026-12-19.backup");
    expect(made.bytes).toBeGreaterThan(0);
    const target = mkdtempSync(join(tmpdir(), "restore-"));
    expect(restoreBackup(join(dataDir, "backups", made.name), target).ok).toBe(true);
  });

  it("a second backup on the same day gets its own name, nothing is overwritten", () => {
    const { store } = setup();
    const first = store.create();
    const second = store.create();
    expect(new Set([first.name, second.name]).size).toBe(2);
    expect(store.list()).toHaveLength(2);
  });

  it("lists newest first with size and time", () => {
    const { store, advance } = setup();
    store.create();
    advance(8 * 86_400_000);
    const later = store.create();
    const list = store.list();
    expect(list.map((b) => b.name)[0]).toBe(later.name);
    expect(list[0]).toMatchObject({ bytes: later.bytes, at: Date.parse("2026-12-27T10:00:00Z") });
  });

  it("only lists its own files", () => {
    const { dataDir, store } = setup();
    mkdirSync(join(dataDir, "backups"), { recursive: true });
    writeFileSync(join(dataDir, "backups", "notes.txt"), "x");
    writeFileSync(join(dataDir, "backups", "assistant-2026-12-19.backup.tmp"), "x");
    expect(store.list()).toEqual([]);
  });

  it("gives the path of a listed backup, and refuses any other name", () => {
    const { dataDir, store } = setup();
    const made = store.create();
    expect(store.pathOf(made.name)).toBe(join(dataDir, "backups", made.name));
    for (const bad of ["../facts.md", "..%2Ffacts.md", "/etc/passwd", "assistant-2026-12-19.backup/../../facts.md", "facts.md", "", "assistant-2026-12-19.backup\0"]) expect(store.pathOf(bad), bad).toBeUndefined();
    expect(store.pathOf("assistant-2020-01-01.backup")).toBeUndefined(); // well-formed but not there
  });

  it("does not follow a link or a folder that has a backup's name", () => {
    const { dataDir, store } = setup();
    mkdirSync(join(dataDir, "backups"), { recursive: true });
    symlinkSync(join(dataDir, "facts.md"), join(dataDir, "backups", "assistant-2026-12-01.backup"));
    symlinkSync(join(dataDir, "nowhere"), join(dataDir, "backups", "assistant-2026-12-02.backup"));
    mkdirSync(join(dataDir, "backups", "assistant-2026-12-03.backup"));
    expect(store.list()).toEqual([]);
    for (const name of ["assistant-2026-12-01.backup", "assistant-2026-12-02.backup", "assistant-2026-12-03.backup"]) expect(store.pathOf(name), name).toBeUndefined();
  });

  it("restores a listed backup into the data folder, keeping what was there aside", () => {
    const { dataDir, store } = setup();
    const made = store.create();
    writeFileSync(join(dataDir, "facts.md"), "- changed later\n");
    const result = store.restore(made.name);
    expect(result.ok).toBe(true);
    expect(readFileSync(join(dataDir, "facts.md"), "utf8")).toContain("Kreis 4");
    expect(readdirSync(dataDir).some((n) => n.startsWith("before-restore-"))).toBe(true);
  });

  it("refuses to restore a name that is not listed", () => {
    const { store } = setup();
    expect(store.restore("../facts.md")).toEqual({ ok: false, error: "There is no such backup." });
  });

  it("the backup folder and files are private", () => {
    const { dataDir, store } = setup();
    const made = store.create();
    expect(statSync(join(dataDir, "backups")).mode & 0o077).toBe(0);
    expect(statSync(join(dataDir, "backups", made.name)).mode & 0o077).toBe(0);
    expect(readdirSync(join(dataDir, "backups"))).toEqual([made.name]);
  });

  it("stops at 60 backups instead of filling the disk, and says so", () => {
    const { store } = setup();
    for (let i = 0; i < 60; i++) store.create();
    expect(() => store.create()).toThrow(/60/);
  });
});
