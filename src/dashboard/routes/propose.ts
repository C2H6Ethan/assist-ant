import type { Confirmation } from "../../confirm/confirmation.ts";

export const BUSY_TEXT = "Another change is waiting. Answer it on the Needs your OK page first, then try again.";

/** Starts a change the owner asked for on a Dashboard page. It only waits for approval; nothing runs here. */
export function proposeOnDashboard(propose: Confirmation["propose"], change: { kind: string; summary: string; params?: Record<string, unknown> }): { ok: true } | { ok: false; text: string } {
  const result = propose({ kind: change.kind, params: change.params ?? {}, summary: change.summary, baseTier: 3, tainted: false, origin: "dashboard" });
  return result.ok ? { ok: true } : { ok: false, text: BUSY_TEXT };
}
