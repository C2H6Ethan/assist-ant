import type { Executor } from "../confirm/confirmation.ts";
import type { StrictMode } from "../settings/strict-mode.ts";

/** Runs the one confirmed settings change: turning strict mode off. Turning it on needs no approval and is done on the Dashboard directly. */
export function createSettingsExecutor(strict: Pick<StrictMode, "set">): Executor {
  return {
    async run(action) {
      if (action.kind !== "settings:strict_off" || action.origin !== "dashboard" || action.tier !== 3) return { ok: false, message: "That did not work. Nothing was changed." };
      strict.set(false);
      return { ok: true, message: `Done: ${action.summary}.` };
    },
  };
}
