import type { Change } from "./changes.ts";

export interface DigestInput {
  changes: Change[];
  /** Today, YYYY-MM-DD. */
  today: string;
  facts: { key: string; savedOn: string; reviewAfter?: string }[];
  skills: { used: number; limit: number };
  notes: { used: number; limit: number };
}

const names = (changes: Change[], kind: Change["kind"]): string[] => [...new Set(changes.filter((c) => c.kind === kind).map((c) => c.name))];
/** A store counts as nearly full from four fifths of its limit, early enough for the owner to tidy up. */
const NEAR_FULL = 0.8;

/**
 * The weekly note, built by code from the change log and the stores (never by the model).
 * "" when nothing changed and nothing needs a look, so a quiet week sends nothing.
 */
export function buildDigest(input: DigestInput): string {
  const lines: string[] = [];
  const line = (label: string, items: string[]): void => {
    if (items.length) lines.push(`${label}: ${items.join(", ")}`);
  };
  line("Remembered", names(input.changes, "fact_saved"));
  line("Forgot", names(input.changes, "fact_forgotten"));
  line("Learned", names(input.changes, "skill_saved"));
  line("Improved skills", names(input.changes, "skill_changed"));
  line("Removed skills", names(input.changes, "skill_deleted"));
  const undone = input.changes.filter((c) => c.kind === "undone").length;
  if (undone) lines.push(`Undone: ${undone}`);
  const due = input.facts.filter((f) => f.reviewAfter !== undefined && f.reviewAfter <= input.today).map((f) => f.key);
  if (due.length) lines.push(`Still true? ${due.join(", ")}`);
  if (input.notes.used >= input.notes.limit * NEAR_FULL) lines.push(`Notes about you: ${input.notes.used} of ${input.notes.limit} used`);
  if (input.skills.used >= input.skills.limit * NEAR_FULL) lines.push(`${input.skills.used} of ${input.skills.limit} skills used`);
  if (lines.length === 0) return "";
  return `This week the assistant changed its own notes:\n${lines.join("\n")}\n\nSee /memory and /skills. Say "undo that" to take back the last change.`;
}
