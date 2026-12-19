import type { UndoLast } from "../memory/undo.ts";
import type { Executor, PendingAction } from "../confirm/confirmation.ts";
import type { FactStore } from "../memory/facts.ts";
import { MEMORY_KIND } from "../memory/kinds.ts";

const FAILED = { ok: false, message: "That did not work. Nothing was changed." } as const;

/** Runs a confirmed memory change. The data is checked again by the store itself. */
export function createMemoryExecutor(store: FactStore, undoLast: UndoLast): Executor {
  return {
    async run(action: PendingAction) {
      const { key, text, label, reviewAfter } = action.params as Record<string, unknown>;
      if (action.kind === MEMORY_KIND.undo) {
        // Something else may have changed since the owner was asked; then nothing is undone.
        if (typeof action.params["expect"] !== "string" || undoLast.peek() !== action.params["expect"]) return FAILED;
        return undoLast.undo().ok ? { ok: true, message: `Done: ${action.summary}.` } : FAILED;
      }
      if (typeof key !== "string") return FAILED;
      if (action.kind === MEMORY_KIND.forget) {
        return store.forget(key).ok ? { ok: true, message: `Done: ${action.summary}.` } : FAILED;
      }
      if (action.kind === MEMORY_KIND.save && typeof text === "string" && (label === "shareable" || label === "sensitive")) {
        const saved = store.save({ key, text, label, ...(typeof reviewAfter === "string" ? { reviewAfter } : {}) });
        return saved.ok ? { ok: true, message: `Done: ${action.summary}.` } : FAILED;
      }
      return FAILED;
    },
  };
}
