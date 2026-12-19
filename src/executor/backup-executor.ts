import type { BackupStore } from "../backup/store.ts";
import type { Executor } from "../confirm/confirmation.ts";

/** Runs a confirmed restore. Only the confirmation machinery calls this. */
export function createBackupExecutor(backups: Pick<BackupStore, "restore">): Executor {
  return {
    async run(action) {
      const name = action.params["name"];
      if (typeof name !== "string") return { ok: false, message: "That did not work. Nothing was changed." };
      const result = backups.restore(name);
      return result.ok ? { ok: true, message: `Done: ${action.summary}.` } : { ok: false, message: "That did not work. Nothing was changed." };
    },
  };
}
