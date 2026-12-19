import type { AuditLog, AuditEvent } from "../audit/log.ts";
import type { ToolOutput } from "./tools.ts";

export const refuse = (text: string): ToolOutput => ({ text, isError: true });
export const ok = (text = "ok"): ToolOutput => ({ text, isError: false });

/** What the model is told after it proposed a change: the owner is being asked, nothing more to do. */
export const WAITING = "Waiting for the owner. Do not ask again.";

/** Write the call down before acting. A call that cannot be written down is refused (returns the refusal), otherwise undefined. */
export function recordOrRefuse(audit: AuditLog, entry: Omit<AuditEvent, "outcome">, refusal: string): ToolOutput | undefined {
  try {
    audit.record({ ...entry, outcome: "ok" });
    return undefined;
  } catch {
    return refuse(refusal);
  }
}
