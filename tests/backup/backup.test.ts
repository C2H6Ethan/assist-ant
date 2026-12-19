import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { beforeEach, describe, expect, it } from "vitest";
import { createBackup, restoreBackup } from "../../src/backup/backup.ts";

let data: string;
let out: string;
const put = (rel: string, text: string) => {
  const p = join(data, rel);
  mkdirSync(join(p, ".."), { recursive: true });
  writeFileSync(p, text);
};

beforeEach(() => {
  data = mkdtempSync(join(tmpdir(), "bk-data-"));
  out = join(mkdtempSync(join(tmpdir(), "bk-out-")), "backup.nasbackup");
  put("facts.md", "- diet | sensitive | 2026-12-19 |  | vegetarian\n");
  put("skills/learned/add-show.md", "---\nname: add-show\n---\nSteps\n");
  put("watches.json", '{"watches":[]}');
  put("secrets/sonarr/apiKey", "super-secret-key-value");
  put("audit.jsonl", '{"kind":"start"}\n');
  put("agent/cwd/session.jsonl", "model conversation");
});

describe("backup", () => {
  it("contains the owner's notes, skills and watches and leaves secrets, audit log and agent sessions out", () => {
    const result = createBackup(data, out, { now: () => Date.UTC(2026, 11, 19) });
    expect(result.files.sort()).toEqual(["facts.md", "skills/learned/add-show.md", "watches.json"]);
    expect(statSync(out).mode & 0o777).toBe(0o600);
    const raw = readFileSync(out);
    expect(raw.includes("super-secret-key-value")).toBe(false);
  });

  it("restores into a new folder with the same content", () => {
    createBackup(data, out);
    const target = mkdtempSync(join(tmpdir(), "bk-restore-"));
    expect(restoreBackup(out, target)).toMatchObject({ ok: true });
    expect(readFileSync(join(target, "facts.md"), "utf8")).toContain("vegetarian");
    expect(readFileSync(join(target, "skills/learned/add-show.md"), "utf8")).toContain("Steps");
    expect(existsSync(join(target, "secrets"))).toBe(false);
  });

  it("refuses to overwrite existing notes unless told to, and then keeps the old files aside", () => {
    createBackup(data, out);
    const target = mkdtempSync(join(tmpdir(), "bk-restore-"));
    writeFileSync(join(target, "facts.md"), "- newer | sensitive | 2026-12-20 |  | different\n");
    expect(restoreBackup(out, target).ok).toBe(false);
    expect(readFileSync(join(target, "facts.md"), "utf8")).toContain("different");
    expect(restoreBackup(out, target, { force: true })).toMatchObject({ ok: true });
    expect(readFileSync(join(target, "facts.md"), "utf8")).toContain("vegetarian");
    const aside = readdirSync(target).find((n) => n.startsWith("before-restore-"));
    expect(aside).toBeDefined();
    expect(readFileSync(join(target, aside!, "facts.md"), "utf8")).toContain("different");
  });

  it("a forced restore also sets aside what was made after the backup, so the data is exactly as it was", () => {
    createBackup(data, out);
    const target = mkdtempSync(join(tmpdir(), "bk-restore-"));
    mkdirSync(join(target, "skills/learned"), { recursive: true });
    writeFileSync(join(target, "skills/learned/made-later.md"), "later");
    writeFileSync(join(target, "watches.json"), "{}");
    writeFileSync(join(target, "login.json"), "keep me"); // not part of backups: untouched
    expect(restoreBackup(out, target, { force: true })).toMatchObject({ ok: true });
    expect(existsSync(join(target, "skills/learned/made-later.md"))).toBe(false);
    const aside = readdirSync(target).find((n) => n.startsWith("before-restore-"))!;
    expect(readFileSync(join(target, aside, "skills/learned/made-later.md"), "utf8")).toBe("later");
    expect(readFileSync(join(target, "login.json"), "utf8")).toBe("keep me");
  });

  it("puts everything back if the restore fails halfway", () => {
    createBackup(data, out); // holds facts.md and skills/learned/add-show.md
    const target = mkdtempSync(join(tmpdir(), "bk-restore-"));
    writeFileSync(join(target, "facts.md"), "- keep me\n");
    mkdirSync(join(target, "skills/learned"), { recursive: true });
    chmodSync(join(target, "skills/learned"), 0o500); // the skill cannot be written
    try {
      const result = restoreBackup(out, target, { force: true });
      expect(result.ok).toBe(false);
      expect(readFileSync(join(target, "facts.md"), "utf8")).toBe("- keep me\n");
    } finally {
      chmodSync(join(target, "skills/learned"), 0o700);
    }
  });

  it("tells where the old files were kept", () => {
    createBackup(data, out);
    const target = mkdtempSync(join(tmpdir(), "bk-restore-"));
    writeFileSync(join(target, "facts.md"), "x");
    const result = restoreBackup(out, target, { force: true });
    expect(result).toMatchObject({ ok: true, keptAside: expect.stringMatching(/^before-restore-/) });
  });

  it.each([
    ["a path that climbs out", "../evil.txt"],
    ["an absolute path", "/tmp/evil.txt"],
    ["a secrets path", "secrets/sonarr/apiKey"],
    ["an unknown file", "run.sh"],
  ])("refuses a backup file holding %s", (_name, rel) => {
    const bad = join(mkdtempSync(join(tmpdir(), "bk-bad-")), "bad.nasbackup");
    writeFileSync(bad, gzipSync(JSON.stringify({ format: "assist-ant-backup", version: 1, createdAt: "x", files: { [rel]: Buffer.from("x").toString("base64") } })));
    const target = mkdtempSync(join(tmpdir(), "bk-restore-"));
    expect(restoreBackup(bad, target).ok).toBe(false);
    expect(readdirSync(target)).toEqual([]);
  });

  it("refuses a file that is not a backup", () => {
    const junk = join(mkdtempSync(join(tmpdir(), "bk-bad-")), "junk");
    writeFileSync(junk, "hello");
    expect(restoreBackup(junk, mkdtempSync(join(tmpdir(), "bk-restore-"))).ok).toBe(false);
  });
});

describe("restore safety", () => {
  it("refuses a restore when a folder on the way is a symbolic link", () => {
    createBackup(data, out);
    const target = mkdtempSync(join(tmpdir(), "bk-restore-"));
    const elsewhere = mkdtempSync(join(tmpdir(), "bk-elsewhere-"));
    mkdirSync(join(target, "skills"));
    symlinkSync(elsewhere, join(target, "skills", "learned"));
    expect(restoreBackup(out, target).ok).toBe(false);
    expect(readdirSync(elsewhere)).toEqual([]);
  });

  it("refuses a bomb that unpacks far too large", () => {
    const bomb = join(mkdtempSync(join(tmpdir(), "bk-bad-")), "bomb.nasbackup");
    writeFileSync(bomb, gzipSync(Buffer.alloc(60 * 1024 * 1024, 32)));
    expect(restoreBackup(bomb, mkdtempSync(join(tmpdir(), "bk-restore-"))).ok).toBe(false);
  });
});
