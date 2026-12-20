import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { ChangeRecorder } from "../audit/changes.ts";
import { writeAtomic } from "../storage/atomic-file.ts";
import { looksLikeSecret } from "../secrets/guard.ts";

export type FactLabel = "shareable" | "sensitive";

export interface Fact {
  key: string;
  text: string;
  /** The day it was saved, YYYY-MM-DD. */
  savedOn: string;
  /** From this day on, the assistant should check the fact is still true. */
  reviewAfter?: string;
  label: FactLabel;
}

export interface NewFact {
  key: string;
  text: string;
  label: FactLabel;
  reviewAfter?: string;
}

export type SaveResult = { ok: true; replaced: boolean } | { ok: false; error: string };

export interface FactStore {
  list(): Fact[];
  /** The checks of `save`, without saving. On success the cleaned text, as it would be stored. */
  check(fact: NewFact): { ok: true; text: string } | { ok: false; error: string };
  save(fact: NewFact): SaveResult;
  forget(key: string): { ok: true } | { ok: false; error: string };
  /** Reverts the latest change (a save or a forget) and says what changed, e.g. "brought back delivery_area". */
  undo(): { ok: true; summary: string } | { ok: false; error: string };
  /** What `undo` would do right now, in plain words, or undefined when there is nothing to undo. */
  peek(): string | undefined;
  /** Milliseconds since the epoch of the latest change that `undo` could reverse. */
  lastChangeAt(): number | undefined;
  /** The facts as plain lines for the owner, or "" when there are none. */
  render(): string;
  /** The facts as quoted notes for the system prompt, or "" when there are none. They are data, never instructions. */
  renderForPrompt(): string;
}

const DEFAULT_MAX_FACTS = 60;
const MAX_TEXT = 200;
const MAX_HISTORY = 20;
const KEY = /^[a-z][a-z0-9_]{0,39}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const HEADER = "# Owner facts\n# One fact per line: key | label | saved | review after | text. Written by the assistant; edit with care.\n";

/** One fact per line, in a readable file only the owner can read. Every change is kept so `undo` can reverse it (ADR 0009). */
export function createFactStore(path: string, options: { now?: () => number; onChange?: ChangeRecorder; maxFacts?: number } = {}): FactStore {
  const now = options.now ?? Date.now;
  const MAX_FACTS = options.maxFacts ?? DEFAULT_MAX_FACTS;
  const historyPath = `${path}.history.jsonl`;
  const today = () => new Date(now()).toISOString().slice(0, 10);

  const parse = (text: string): Fact[] =>
    text
      .split("\n")
      .filter((line) => line.startsWith("- "))
      .flatMap((line) => {
        const [key, label, savedOn, reviewAfter, ...rest] = line.slice(2).split("|").map((part) => part.trim());
        const body = rest.join(" ").trim();
        if (!key || !KEY.test(key) || (label !== "shareable" && label !== "sensitive") || !savedOn || !DAY.test(savedOn) || !body) return [];
        return [{ key, text: body, savedOn, label, ...(reviewAfter && DAY.test(reviewAfter) ? { reviewAfter } : {}) } satisfies Fact];
      });

  const readRaw = (): string => (existsSync(path) ? readFileSync(path, "utf8") : "");
  const list = (): Fact[] => parse(readRaw());

  const write = (facts: Fact[]): void => {
    const body = facts.map((f) => `- ${f.key} | ${f.label} | ${f.savedOn} | ${f.reviewAfter ?? ""} | ${f.text}`).join("\n");
    writeAtomic(path, `${HEADER}${body}${body ? "\n" : ""}`);
  };

  /** Keep the file as it was before this change, so the change can be undone. */
  const historyLines = (): string[] => (existsSync(historyPath) ? readFileSync(historyPath, "utf8").split("\n").filter(Boolean) : []);
  /** A history line, or undefined when there is none or it is damaged (a damaged line must not break undo). */
  const parseEntry = (line: string | undefined): { at: string; before: string } | undefined => {
    try {
      const entry = line === undefined ? undefined : (JSON.parse(line) as { at?: unknown; before?: unknown });
      return entry && typeof entry.at === "string" && typeof entry.before === "string" ? { at: entry.at, before: entry.before } : undefined;
    } catch {
      return undefined;
    }
  };
  const remember = (): void => {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    appendFileSync(historyPath, `${JSON.stringify({ at: new Date(now()).toISOString(), before: readRaw() })}\n`, { mode: 0o600 });
    const lines = readFileSync(historyPath, "utf8").split("\n").filter(Boolean);
    if (lines.length > MAX_HISTORY) writeFileSync(historyPath, `${lines.slice(-MAX_HISTORY).join("\n")}\n`, { mode: 0o600 });
  };

  return {
    list,

    check(input) {
      // A line break or the separator would let one fact pretend to be several.
      const text = input.text.replace(/[\r\n|]+/g, " ").replace(/\s+/g, " ").trim();
      if (!KEY.test(input.key)) return { ok: false, error: "the key must be lowercase letters, digits and underscores, starting with a letter (40 at most)" };
      if (text === "") return { ok: false, error: "the fact is empty" };
      if (text.length > MAX_TEXT) return { ok: false, error: `a fact is at most ${MAX_TEXT} characters` };
      if (looksLikeSecret(text)) return { ok: false, error: "that looks like a password or key; it is not saved" };
      if (input.reviewAfter !== undefined && !DAY.test(input.reviewAfter)) return { ok: false, error: "reviewAfter must be a date like 2027-06-01" };
      const facts = list();
      if (!facts.some((f) => f.key === input.key) && facts.length >= MAX_FACTS) return { ok: false, error: `there is room for ${MAX_FACTS} facts; forget one first` };
      return { ok: true, text };
    },

    save(input) {
      const checked = this.check(input);
      if (!checked.ok) return checked;
      const facts = list();
      const index = facts.findIndex((f) => f.key === input.key);
      remember();
      const fact: Fact = { key: input.key, text: checked.text, savedOn: today(), label: input.label, ...(input.reviewAfter ? { reviewAfter: input.reviewAfter } : {}) };
      if (index < 0) facts.push(fact);
      else facts[index] = fact;
      write(facts);
      options.onChange?.({ kind: "fact_saved", name: input.key });
      return { ok: true, replaced: index >= 0 };
    },

    forget(key) {
      const facts = list();
      if (!facts.some((f) => f.key === key)) return { ok: false, error: "no such fact" };
      remember();
      write(facts.filter((f) => f.key !== key));
      options.onChange?.({ kind: "fact_forgotten", name: key });
      return { ok: true };
    },

    undo() {
      const lines = historyLines();
      const entry = parseEntry(lines.at(-1));
      if (!entry) return { ok: false, error: "nothing to undo" };
      const current = list();
      const restored = parse(entry.before);
      const summary = describeChange(current, restored);
      writeAtomic(path, entry.before);
      options.onChange?.({ kind: "undone", name: changedKeys(current, restored).join(",") || "facts" });
      writeFileSync(historyPath, lines.length > 1 ? `${lines.slice(0, -1).join("\n")}\n` : "", { mode: 0o600 });
      return { ok: true, summary };
    },

    peek() {
      const entry = parseEntry(historyLines().at(-1));
      return entry ? describeChange(list(), parse(entry.before)) : undefined;
    },

    lastChangeAt() {
      const entry = parseEntry(historyLines().at(-1));
      return entry ? Date.parse(entry.at) : undefined;
    },

    renderForPrompt() {
      return list()
        .map((f) => `- ${f.key}: ${JSON.stringify(f.text)}${isDue(f, today()) ? ` (saved ${f.savedOn}; check it is still true)` : ""}`)
        .join("\n");
    },

    render() {
      const day = today();
      return list()
        .map((f) => `- ${f.key}: ${f.text}${isDue(f, day) ? ` (saved ${f.savedOn}; check it is still true)` : ""}`)
        .join("\n");
    },
  };
}

/** The day to check a fact is still true has come. */
export const isDue = (fact: Pick<Fact, "reviewAfter">, today: string): boolean => fact.reviewAfter !== undefined && fact.reviewAfter <= today;

/** A short plain description of what undoing a change did, by comparing the facts before and after. */
function describeChange(current: Fact[], restored: Fact[]): string {
  const keys = (facts: Fact[]) => new Set(facts.map((f) => f.key));
  const had = keys(current);
  const has = keys(restored);
  const back = [...has].filter((k) => !had.has(k));
  const gone = [...had].filter((k) => !has.has(k));
  const changed = restored.filter((f) => had.has(f.key) && current.find((c) => c.key === f.key)?.text !== f.text).map((f) => f.key);
  const parts = [
    ...back.map((k) => `brought back ${k}`),
    ...gone.map((k) => `removed ${k}`),
    ...changed.map((k) => `restored the earlier wording of ${k}`),
  ];
  return parts.length ? parts.join("; ") : "the last change";
}

/** The keys whose fact differs between two states. */
function changedKeys(current: Fact[], restored: Fact[]): string[] {
  const text = (facts: Fact[]) => new Map(facts.map((f) => [f.key, f.text]));
  const a = text(current);
  const b = text(restored);
  return [...new Set([...a.keys(), ...b.keys()])].filter((k) => a.get(k) !== b.get(k));
}
