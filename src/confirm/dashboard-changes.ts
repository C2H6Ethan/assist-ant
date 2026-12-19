import type { PendingAction } from "./confirmation.ts";

/** The kinds of change that only the owner can start, on the Dashboard. The agent has no tool that produces them. */
export const RESTORE_KIND = "backup:restore";
export const STRICT_OFF_KIND = "settings:strict_off";

/** True only for a change the owner started on the Dashboard and that needed the Dashboard to approve. Executors of these kinds check it again. */
export const startedOnDashboard = (action: PendingAction): boolean => action.origin === "dashboard" && action.tier === 3;
export const TURN_ON_KIND = "connectors:turn_on";
export const CHANGE_ADDRESS_KIND = "connectors:change_address";
