import { writeAtomic } from "../storage/atomic-file.ts";
import { isBoolean, isNumber, readField } from "../storage/json-file.ts";
import type { BackupStore } from "./store.ts";

const DAY_MS = 86_400_000;
const WEEK_MS = 7 * DAY_MS;

export interface AutoBackupSwitch {
  isOn(): boolean;
  set(on: boolean): void;
}

/** Whether the weekly backup runs. On until the owner turns it off; a file that cannot be read means on. */
export function createAutoBackupSwitch(path: string): AutoBackupSwitch {
  let on = readField(path, "autoBackup", isBoolean) ?? true;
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
  onSuccess?: (name: string) => void;
}

/** The weekly backup. The time of the try is written down before it starts, so a failure is retried next week, not every minute. */
export function createAutoBackup(deps: AutoBackupDeps): AutoBackup {
  const lastTry = (): number => readField(deps.statePath, "lastTry", isNumber) ?? 0;
  return {
    async tick() {
      if (!deps.isOn() || deps.now() - lastTry() < WEEK_MS) return;
      writeAtomic(deps.statePath, JSON.stringify({ lastTry: deps.now() }));
      try {
        const made = deps.store.create("auto");
        deps.onSuccess?.(made.name);
      } catch (error) {
        // A failed try is repeated the next day, not after a whole week without a backup.
        writeAtomic(deps.statePath, JSON.stringify({ lastTry: deps.now() - WEEK_MS + DAY_MS }));
        deps.onFailure(error instanceof Error ? error.message : "The weekly backup could not be made.");
      }
    },
  };
}
