import { existsSync, lstatSync, type Stats, mkdirSync, readdirSync, rmSync, utimesSync } from "node:fs";
import { join } from "node:path";
import { dayIn } from "../text/day.ts";
import { createBackup, restoreBackup, type RestoreResult } from "./backup.ts";

export interface BackupInfo {
  name: string;
  bytes: number;
  /** Made by the weekly job, not by the owner. */
  auto: boolean;
  /** Milliseconds since the epoch. */
  at: number;
}

export interface BackupStore {
  /** Newest first. */
  list(): BackupInfo[];
  /** Makes a backup now. Throws a plain message when there are already too many. An automatic one also removes the automatic ones beyond the newest 8; the owner's own are never removed. */
  create(kind?: "manual" | "auto"): { name: string; bytes: number };
  /** Puts a listed backup back. What it replaces is kept aside in the data folder. Only the confirmation machinery may call this. */
  restore(name: string): RestoreResult;
  /** The path of a backup that is in the list, or undefined for any other name. */
  pathOf(name: string): string | undefined;
  /** The folder the backups are saved in, for the owner to find them. */
  folder: string;
}

/** A regular file only: a link or a folder with a backup's name is not a backup. */
const regularFile = (path: string): Stats | undefined => {
  try {
    const info = lstatSync(path);
    return info.isFile() ? info : undefined;
  } catch {
    return undefined;
  }
};

const NAME = /^assistant-\d{4}-\d{2}-\d{2}(-auto)?(-\d+)?\.backup$/;
const KEEP_AUTO = 8;
const MAX_BACKUPS = 60;

export interface BackupStoreDeps {
  dataDir: string;
  now: () => number;
  timeZone: string;
}

/** The backups the Dashboard makes and lists, in one folder of the data directory. Nothing in it is ever deleted by the program. */
export function createBackupStore({ dataDir, now, timeZone }: BackupStoreDeps): BackupStore {
  const folder = join(dataDir, "backups");
  const list = (): BackupInfo[] => {
    if (!existsSync(folder)) return [];
    return readdirSync(folder)
      .filter((name) => NAME.test(name))
      .flatMap((name) => {
        const info = regularFile(join(folder, name));
        return info ? [{ name, bytes: info.size, auto: name.includes("-auto"), at: info.mtimeMs }] : [];
      })
      .sort((a, b) => b.at - a.at || b.name.localeCompare(a.name));
  };

  const pathOf = (name: string): string | undefined => (NAME.test(name) && regularFile(join(folder, name)) ? join(folder, name) : undefined);

  return {
    folder,
    list,
    create(kind = "manual") {
      // An automatic backup first makes room by removing the automatic ones beyond the newest 7, so it ends with 8 and the cap cannot block it.
      if (kind === "auto") for (const old of list().filter((b) => b.auto).slice(KEEP_AUTO - 1)) rmSync(join(folder, old.name), { force: true });
      if (list().length >= MAX_BACKUPS) throw new Error(`There are already ${MAX_BACKUPS} backups. Delete old ones in the backup folder first.`);
      mkdirSync(folder, { recursive: true, mode: 0o700 });
      const day = dayIn(now(), timeZone);
      const stem = kind === "auto" ? `assistant-${day}-auto` : `assistant-${day}`;
      let name = `${stem}.backup`;
      for (let n = 2; existsSync(join(folder, name)); n++) name = `${stem}-${n}.backup`;
      createBackup(dataDir, join(folder, name), { now });
      utimesSync(join(folder, name), now() / 1000, now() / 1000); // the list shows when it was made, by the same clock as everything else
      return { name, bytes: regularFile(join(folder, name))?.size ?? 0 };
    },
    restore(name) {
      const path = pathOf(name);
      return path ? restoreBackup(path, dataDir, { force: true, now }) : { ok: false, error: "There is no such backup." };
    },
    pathOf,
  };
}
