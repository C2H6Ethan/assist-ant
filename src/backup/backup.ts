import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import { writeAtomic } from "../storage/atomic-file.ts";

/** A backup of notes and skills is small; a bigger one is refused instead of filling the memory. */
const MAX_BACKUP_BYTES = 50 * 1024 * 1024;
const FORMAT = "assist-ant-backup";

/** What a backup holds: the owner's notes, learned skills, watches and their histories. Never secrets, the audit log or agent sessions. */
const INCLUDED: RegExp[] = [
  /^facts\.md(\.history\.jsonl)?$/,
  /^skills\/(learned|authored)\/[a-z0-9-]+\.md$/,
  /^skills\/skill-history\.jsonl$/,
  /^watches\.json$/,
  /^changes\.jsonl$/,
  /^(digest|nightly)\.json$/,
];
const isIncluded = (rel: string): boolean => INCLUDED.some((pattern) => pattern.test(rel));

/** Every regular file under a folder, as paths relative to it with forward slashes. Symbolic links are skipped. */
function walk(root: string, rel = ""): string[] {
  const dir = join(root, rel);
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((name) => {
    const child = rel ? `${rel}/${name}` : name;
    const info = lstatSync(join(root, child));
    return info.isDirectory() ? walk(root, child) : info.isFile() ? [child] : [];
  });
}

export function createBackup(dataDir: string, outPath: string, options: { now?: () => number } = {}): { files: string[] } {
  const files = walk(dataDir).filter(isIncluded);
  const bundle = {
    format: FORMAT,
    version: 1,
    createdAt: new Date((options.now ?? Date.now)()).toISOString(),
    files: Object.fromEntries(files.map((rel) => [rel, readFileSync(join(dataDir, rel)).toString("base64")])),
  };
  mkdirSync(dirname(outPath), { recursive: true });
  writeAtomic(outPath, gzipSync(JSON.stringify(bundle)));
  return { files };
}

export type RestoreResult = { ok: true; files: string[]; keptAside?: string } | { ok: false; error: string };

/** Puts a backup into a data folder. Existing files are only replaced with `force`, and then moved to `before-restore-<time>` first. */
export function restoreBackup(backupPath: string, dataDir: string, options: { force?: boolean; now?: () => number } = {}): RestoreResult {
  let bundle: { format?: unknown; version?: unknown; files?: unknown };
  try {
    bundle = JSON.parse(gunzipSync(readFileSync(backupPath), { maxOutputLength: MAX_BACKUP_BYTES }).toString("utf8"));
  } catch {
    return { ok: false, error: "that is not a backup file" };
  }
  if (bundle.format !== FORMAT || bundle.version !== 1 || typeof bundle.files !== "object" || bundle.files === null) return { ok: false, error: "that is not a backup file of this version" };
  const entries = Object.entries(bundle.files as Record<string, unknown>);
  // Every name is checked before anything is written: one bad entry means nothing is restored.
  for (const [rel, content] of entries) {
    if (typeof content !== "string" || rel.includes("..") || rel.startsWith("/") || rel.includes("\\") || !isIncluded(rel)) return { ok: false, error: `the backup holds a file that is not allowed: ${rel.slice(0, 60)}` };
  }
  // A symbolic link in the data folder must not lead the restore somewhere else.
  for (const [rel] of entries) {
    const parts = rel.split("/").slice(0, -1);
    for (let i = 1; i <= parts.length; i++) {
      const dir = join(dataDir, ...parts.slice(0, i));
      if (existsSync(dir) && !lstatSync(dir).isDirectory()) return { ok: false, error: `${parts.slice(0, i).join("/")} is not a normal folder` };
    }
  }
  const clashing = entries.map(([rel]) => rel).filter((rel) => existsSync(join(dataDir, rel)));
  if (clashing.length && !options.force) return { ok: false, error: `these files already exist: ${clashing.join(", ")}. Use force to replace them (the old ones are kept aside).` };
  // A forced restore makes the data exactly what the backup holds: files made after it are set aside too, not left mixed in.
  const toSetAside = options.force ? [...new Set([...clashing, ...walk(dataDir).filter(isIncluded)])] : clashing;
  const keptAside = toSetAside.length ? `before-restore-${new Date((options.now ?? Date.now)()).toISOString().replace(/[:.]/g, "-")}` : undefined;
  const moved: string[] = [];
  const written: string[] = [];
  try {
    for (const rel of toSetAside) {
      const to = join(dataDir, keptAside!, rel);
      mkdirSync(dirname(to), { recursive: true, mode: 0o700 });
      renameSync(join(dataDir, rel), to);
      moved.push(rel);
    }
    for (const [rel, content] of entries) {
      writeAtomic(join(dataDir, rel), Buffer.from(content as string, "base64"));
      written.push(rel);
    }
  } catch {
    // Go back to how it was: take away what was just written, then put the old files back.
    for (const rel of written) rmSync(join(dataDir, rel), { force: true });
    for (const rel of moved) renameSync(join(dataDir, keptAside!, rel), join(dataDir, rel));
    return { ok: false, error: "the restore could not be finished, so nothing was changed" };
  }
  return { ok: true, files: entries.map(([rel]) => rel), ...(keptAside ? { keptAside } : {}) };
}
