import type { Executor } from "../confirm/confirmation.ts";
import type { AuditLog } from "./log.ts";

/**
 * Writes down that an approved action starts and how it ends. The "started" line comes first and, if it cannot be written, the action does not run:
 * nothing the assistant changes may leave no trace.
 */
export function auditedExecutor(inner: Executor, audit: AuditLog): Executor {
  return {
    async run(action) {
      const detail = { id: action.id, tier: action.tier, origin: action.origin, summary: action.summary };
      try {
        audit.record({ kind: "action", op: action.kind, outcome: "started", detail });
      } catch {
        return { ok: false, message: "Nothing was changed, because the log could not be written." };
      }
      const result = await inner.run(action).catch(() => ({ ok: false, message: "Something went wrong." }));
      try {
        audit.record({ kind: "action", op: action.kind, outcome: result.ok ? "ok" : "failed", detail: { ...detail, message: result.message } });
      } catch {
        // The change already happened; a log that cannot be written must not hide its result from the owner.
      }
      return result;
    },
  };
}
