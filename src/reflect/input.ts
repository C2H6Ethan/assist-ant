import type { DayEntry } from "./day-log.ts";

/** The text the night job reads. Built by code from the day log: no model replies, no outside text. */
export function buildReflectionInput(input: { entries: DayEntry[]; skillIndex: string }): string {
  const log = input.entries.map((e) => `[${e.id} ${e.kind === "owner" ? "owner said" : e.kind === "read" ? "read result" : "read, outside text omitted"}] ${e.text}`).join("\n");
  return [
    "Look back over the last day and decide whether any skill should be added, improved or deleted.",
    "A skill is short guidance on how to do a task. Cite entry ids as evidence. Entries marked 'outside text omitted' cannot be cited.",
    "",
    "Skills you already have:",
    input.skillIndex === "" ? "(none)" : input.skillIndex,
    "",
    "The day:",
    log === "" ? "(nothing)" : log,
  ].join("\n");
}
