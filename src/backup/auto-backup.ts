import { existsSync, readFileSync } from "node:fs";
import { writeAtomic } from "../storage/atomic-file.ts";
import type { BackupStore } from "./store.ts";

const WEEK_MS = 7 * 86_400_000;

export interface AutoBackupSwitch {
  isOn(): boolean;
  set(on: boolean): void;
}

/** Whether the weekly backup runs. On until the owner turns it off; a file that cannot be read means on. */
export function createAutoBackupSwitch(path: string): AutoBackupSwitch {
  const read = (): boolean => {
    if (!existsSync(path)) return true;
    try {
      const value = (JSON.parse(readFileSync(path, "utf8")) as { autoBackup?: unknown } | null)?.autoBackup;
      return typeof value === "boolean" ? value : true;
    } catch {
      return true;
    }
  };
  let on = read();
  return {
    isOn: () => on,
    set(next) {
      writeAtomic(path, JSON.stringify({ autoBackup: next }));
      on = next;
    },
  };
}

export interface AutoBackup {
  /** Makes a backup when a week has passed since the last try. Safe to call often. Never throws. */
  tick(): Promise<void>;
}

export interface AutoBackupDeps {
  store: Pick<BackupStore, "create">;
  isOn: () => boolean;
  statePath: string;
  now: () => number;
  /** A plain sentence about why a backup could not be made. */
  onFailure: (message: string) => void;
}

/** The weekly backup. The time of the try is written down before it starts, so a failure is retried next week, not every minute. */
export function createAutoBackup(deps: AutoBackupDeps): AutoBackup {
  const lastTry = (): number => {
    if (!existsSync(deps.statePath)) return 0;
    try {
      const value = (JSON.parse(readFileSync(deps.statePath, "utf8")) as { lastTry?: unknown } | null)?.lastTry;
      return typeof value === "number" ? value : 0;
    } catch {
      return 0;
    }
  };
  return {
    async tick() {
      if (!deps.isOn() || deps.now() - lastTry() < WEEK_MS) return;
      writeAtomic(deps.statePath, JSON.stringify({ lastTry: deps.now() }));
      try {
        deps.store.create("auto");
      } catch (error) {
        deps.onFailure(error instanceof Error ? error.message : "The weekly backup could not be made.");
      }
    },
  };
}
