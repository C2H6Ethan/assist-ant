import type { BackupStore } from "../../backup/store.ts";
import { page, plain, queryValue, redirect } from "../http.ts";
import { backupPage } from "../pages/backup.ts";
import type { Context, Handler, Record, Routes } from "./context.ts";

export interface BackupDeps {
  backups: BackupStore;
  now: () => number;
  timeZone: string;
  record: Record;
}

/** Make a backup, list the ones made, and download one of them by its listed name. */
export function backupRoutes(deps: BackupDeps): Routes {
  const { record } = deps;
  const backupView = (ctx: Context, extra: { result?: string; problem?: string } = {}) => ({ backups: deps.backups.list(), folder: deps.backups.folder, now: deps.now(), timeZone: deps.timeZone, result: queryValue(ctx.req, "result"), ...extra });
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

  return { "GET /backup": showBackup, "POST /backup/create": createBackup, "GET /backup/download": downloadBackup };
}
