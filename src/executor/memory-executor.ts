import type { Executor, PendingAction } from "../confirm/confirmation.ts";
import type { FactStore } from "../memory/facts.ts";

const FAILED = { ok: false, message: "That did not work. Nothing was changed." } as const;

/** Runs a confirmed memory change. The data is checked again by the store itself. */
export function createMemoryExecutor(store: FactStore): Executor {
  return {
    async run(action: PendingAction) {
      const { key, text, label, reviewAfter } = action.params as Record<string, unknown>;
      if (typeof key !== "string") return FAILED;
      if (action.kind === "memory:forget_fact") {
        return store.forget(key).ok ? { ok: true, message: `Done: ${action.summary}.` } : FAILED;
      }
      if (action.kind === "memory:save_fact" && typeof text === "string" && (label === "shareable" || label === "sensitive")) {
        const saved = store.save({ key, text, label, ...(typeof reviewAfter === "string" ? { reviewAfter } : {}) });
        return saved.ok ? { ok: true, message: `Done: ${action.summary}.` } : FAILED;
      }
      return FAILED;
    },
  };
}
