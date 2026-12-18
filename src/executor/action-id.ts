import { randomUUID } from "node:crypto";

/** Random ID for one pending action. */
export function newActionId(): string {
  return randomUUID();
}
