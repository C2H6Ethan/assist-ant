import type { Confirmation } from "../../confirm/confirmation.ts";

export const BUSY_TEXT = "Another change is waiting. Answer it on the Needs your OK page first, then try again.";

/** Starts a change the owner asked for on a Dashboard page. It only waits for approval; nothing runs here. */
export function proposeOnDashboard(propose: Confirmation["propose"], change: { kind: string; summary: string; params?: Record<string, unknown> }): { ok: true; id: string } | { ok: false; text: string } {
  const result = propose({ kind: change.kind, params: change.params ?? {}, summary: change.summary, baseTier: 3, tainted: false, origin: "dashboard" });
  return result.ok ? { ok: true, id: result.action.id } : { ok: false, text: BUSY_TEXT };
}

/**
 * A change the owner made by pressing the button on the page that shows what it does: that press is the approval,
 * so it runs at once, through the same record as every other change.
 */
export async function doOnDashboard(actions: Pick<Confirmation, "propose" | "approveOnDashboard">, change: Parameters<typeof proposeOnDashboard>[1], recorded?: () => void): Promise<{ ok: true } | { ok: false; text: string }> {
  const waiting = proposeOnDashboard(actions.propose, change);
  if (!waiting.ok) return waiting;
  recorded?.();
  const outcome = await actions.approveOnDashboard(waiting.id);
  return outcome.handled && !outcome.failed ? { ok: true } : { ok: false, text: "That did not work. Nothing was changed." };
}
