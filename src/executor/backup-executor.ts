import type { BackupStore } from "../backup/store.ts";
import type { Executor } from "../confirm/confirmation.ts";

/** Runs a confirmed restore. Only the confirmation machinery calls this. */
export function createBackupExecutor(backups: Pick<BackupStore, "restore">): Executor {
  return {
    async run(action) {
      const name = action.params["name"];
      const failed = { ok: false as const, message: "That did not work. It may be partly done; please check." };
      if (typeof name !== "string") return failed;
      return backups.restore(name).ok ? { ok: true, message: `Done: ${action.summary}.` } : failed;
    },
  };
}
