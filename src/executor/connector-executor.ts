import type { Executor, PendingAction } from "../confirm/confirmation.ts";
import type { ConnectorWriter } from "../connectors/engine.ts";

/** Runs a confirmed connector write. Only the confirmation machinery calls this (ADR 0003). */
export function createConnectorExecutor(writer: ConnectorWriter): Executor {
  return {
    async run(action: PendingAction) {
      const data = action.params;
      if (typeof data["connector"] !== "string" || typeof data["op"] !== "string" || typeof data["params"] !== "object" || data["params"] === null) {
        return { ok: false, message: "That did not work. Nothing was changed." };
      }
      const fills = typeof data["fills"] === "object" && data["fills"] !== null ? (data["fills"] as Record<string, string>) : {};
      const result = await writer.execute({ connector: data["connector"], op: data["op"], params: data["params"] as Record<string, unknown>, fills });
      // A failed write may still have done part of its work (a timeout, a stack that was half updated).
      return result.ok ? { ok: true, message: `Done: ${action.summary}.` } : { ok: false, message: "That did not work. It may be partly done; please check." };
    },
  };
}
