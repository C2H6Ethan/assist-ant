import type { Confirmation } from "./confirmation.ts";

export type { Origin, ProposalInput, ProposeResult } from "./confirmation.ts";

/**
 * The only part of the confirmation machinery that model-reachable code may use:
 * it can create a pending action, never confirm or run one (ADR 0003).
 */
export type Proposer = Pick<Confirmation, "propose">;
