import { RESTORE_KIND } from "../../confirm/dashboard-changes.ts";
import type { Confirmation } from "../../confirm/confirmation.ts";
import type { AutoBackupSwitch } from "../../backup/auto-backup.ts";
import type { BackupStore } from "../../backup/store.ts";
import { page, plain, queryValue, redirect } from "../http.ts";
import { backupPage } from "../pages/backup.ts";
import { restorePage, restoreSummary } from "../pages/restore.ts";
import type { Context, Handler, Record, Routes } from "./context.ts";
import { proposeOnDashboard } from "./propose.ts";

export interface BackupDeps {
  backups: BackupStore;
  autoBackup: AutoBackupSwitch;
  /** Starts a change that then waits for the owner's approval. The Dashboard never runs a restore itself. */
  propose: Confirmation["propose"];
  now: () => number;
  timeZone: string;
  record: Record;
}

/** Make a backup, list the ones made, and download one of them by its listed name. */
export function backupRoutes(deps: BackupDeps): Routes {
  const { record } = deps;
  const backupView = (ctx: Context, extra: { result?: string; problem?: string } = {}) => ({ backups: deps.backups.list(), autoBackup: deps.autoBackup.isOn(), folder: deps.backups.folder, now: deps.now(), timeZone: deps.timeZone, result: queryValue(ctx.req, "result"), ...extra });
  const showBackup: Handler = (ctx) => page(200, backupPage(backupView(ctx), ctx.chrome!));
  const createBackup: Handler = (ctx) => {
    try {
      const made = deps.backups.create();
      record("create_backup", "ok", { name: made.name });
    } catch (error) {
      const problem = error instanceof Error ? error.message : "The backup could not be made.";
      record("create_backup", "failed", { reason: problem });
      return page(400, backupPage(backupView(ctx, { problem }), ctx.chrome!));
    }
    return redirect("/backup?result=made");
  };
  const downloadBackup: Handler = (ctx) => {
    const name = queryValue(ctx.req, "name") ?? "";
    const path = deps.backups.pathOf(name);
    if (!path) {
      record("download_backup", "refused", { name: name.slice(0, 80) });
      return plain(404, "There is no such backup.");
    }
    record("download_backup", "ok", { name });
    return { status: 200, file: { path, name } };
  };

  const listed = (name: string) => deps.backups.list().find((b) => b.name === name);
  const askRestore: Handler = (ctx) => {
    const backup = listed(queryValue(ctx.req, "name") ?? "");
    return backup ? page(200, restorePage(backup, deps.timeZone, ctx.chrome!)) : plain(404, "There is no such backup.");
  };
  const startRestore: Handler = (ctx) => {
    const backup = listed(ctx.form["name"] ?? "");
    if (!backup) return plain(404, "There is no such backup.");
    const result = proposeOnDashboard(deps.propose, { kind: RESTORE_KIND, params: { name: backup.name }, summary: restoreSummary(backup, deps.timeZone) });
    if (!result.ok) return page(409, restorePage(backup, deps.timeZone, ctx.chrome!, result.text));
    record("propose_restore", "ok", { name: backup.name });
    return redirect("/needs-your-ok");
  };

  const setAuto = (on: boolean): Handler => () => {
    deps.autoBackup.set(on);
    record(on ? "auto_backup_on" : "auto_backup_off", "ok");
    return redirect("/backup");
  };

  return { "POST /backup/auto-on": setAuto(true), "POST /backup/auto-off": setAuto(false), "GET /backup/restore": askRestore, "POST /backup/restore": startRestore, "GET /backup": showBackup, "POST /backup/create": createBackup, "GET /backup/download": downloadBackup };
}
