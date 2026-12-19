import type { Executor, PendingAction } from "../confirm/confirmation.ts";
import { WATCH_KIND } from "../watch/kinds.ts";
import type { NewWatch, WatchStore } from "../watch/store.ts";

const FAILED = { ok: false, message: "That did not work. Nothing was changed." } as const;

/** Runs a confirmed watch change. The store checks the data again; a watch is data only and never runs code. */
export function createWatchExecutor(store: WatchStore): Executor {
  return {
    async run(action: PendingAction) {
      if (action.kind === WATCH_KIND.create) {
        const result = store.add(action.params as unknown as NewWatch);
        return result.ok ? { ok: true, message: `Done: ${action.summary}.` } : { ok: false, message: `That did not work: ${result.error}.` };
      }
      if (action.kind === WATCH_KIND.delete) {
        const id = action.params["id"];
        return typeof id === "string" && store.delete(id).ok ? { ok: true, message: `Done: ${action.summary}.` } : FAILED;
      }
      return FAILED;
    },
  };
}
