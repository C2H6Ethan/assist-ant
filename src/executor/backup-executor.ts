import type { BackupStore } from "../backup/store.ts";
import type { Executor } from "../confirm/confirmation.ts";
import { RESTORE_KIND, startedOnDashboard } from "../confirm/dashboard-changes.ts";

/** Runs a confirmed restore. Only the confirmation machinery calls this. */
export function createBackupExecutor(backups: Pick<BackupStore, "restore">): Executor {
  return {
    async run(action) {
      const name = action.params["name"];
      const failed = { ok: false as const, message: "That did not work. It may be partly done; please check." };
      if (typeof name !== "string") return failed;
      if (action.kind !== RESTORE_KIND || !startedOnDashboard(action)) return { ok: false, message: "That did not work. Nothing was changed." }; // a restore may only be run for the owner's Dashboard approval
      const result = backups.restore(name);
      return result.ok ? { ok: true, message: `Done: ${action.summary}.${result.keptAside ? ` The files it replaced are in the folder ${result.keptAside}.` : ""}` } : failed;
    },
  };
}
