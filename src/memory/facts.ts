import { appendFileSync, chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { dirname } from "node:path";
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
  save(fact: NewFact): SaveResult;
  forget(key: string): { ok: true } | { ok: false; error: string };
  /** Reverts the latest change (a save or a forget). */
  undo(): { ok: true } | { ok: false; error: string };
  /** The facts as lines for the system prompt, or "" when there are none. */
  render(): string;
}

const MAX_FACTS = 60;
const MAX_TEXT = 200;
const MAX_HISTORY = 20;
const KEY = /^[a-z][a-z0-9_]{0,39}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const HEADER = "# Owner facts\n# One fact per line: key | label | saved | review after | text. Written by the assistant; edit with care.\n";

/** One fact per line, in a readable file only the owner can read. Every change is kept so `undo` can reverse it (ADR 0009). */
export function createFactStore(path: string, options: { now?: () => number } = {}): FactStore {
  const now = options.now ?? Date.now;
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
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    const body = facts.map((f) => `- ${f.key} | ${f.label} | ${f.savedOn} | ${f.reviewAfter ?? ""} | ${f.text}`).join("\n");
    const temp = `${path}.${randomUUID()}.tmp`;
    writeFileSync(temp, `${HEADER}${body}${body ? "\n" : ""}`, { mode: 0o600 });
    renameSync(temp, path);
    chmodSync(path, 0o600);
  };

  /** Keep the file as it was before this change, so the change can be undone. */
  const remember = (): void => {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    appendFileSync(historyPath, `${JSON.stringify({ at: new Date(now()).toISOString(), before: readRaw() })}\n`, { mode: 0o600 });
    const lines = readFileSync(historyPath, "utf8").split("\n").filter(Boolean);
    if (lines.length > MAX_HISTORY) writeFileSync(historyPath, `${lines.slice(-MAX_HISTORY).join("\n")}\n`, { mode: 0o600 });
  };

  return {
    list,

    save(input) {
      // A line break or the separator would let one fact pretend to be several.
      const text = input.text.replace(/[\r\n|]+/g, " ").replace(/\s+/g, " ").trim();
      if (!KEY.test(input.key)) return { ok: false, error: "the key must be lowercase letters, digits and underscores, starting with a letter (40 at most)" };
      if (text === "") return { ok: false, error: "the fact is empty" };
      if (text.length > MAX_TEXT) return { ok: false, error: `a fact is at most ${MAX_TEXT} characters` };
      if (looksLikeSecret(text)) return { ok: false, error: "that looks like a password or key; it is not saved" };
      if (input.reviewAfter !== undefined && !DAY.test(input.reviewAfter)) return { ok: false, error: "reviewAfter must be a date like 2027-06-01" };

      const facts = list();
      const index = facts.findIndex((f) => f.key === input.key);
      if (index < 0 && facts.length >= MAX_FACTS) return { ok: false, error: `there is room for ${MAX_FACTS} facts; forget one first` };
      remember();
      const fact: Fact = { key: input.key, text, savedOn: today(), label: input.label, ...(input.reviewAfter ? { reviewAfter: input.reviewAfter } : {}) };
      if (index < 0) facts.push(fact);
      else facts[index] = fact;
      write(facts);
      return { ok: true, replaced: index >= 0 };
    },

    forget(key) {
      const facts = list();
      if (!facts.some((f) => f.key === key)) return { ok: false, error: "no such fact" };
      remember();
      write(facts.filter((f) => f.key !== key));
      return { ok: true };
    },

    undo() {
      if (!existsSync(historyPath)) return { ok: false, error: "nothing to undo" };
      const lines = readFileSync(historyPath, "utf8").split("\n").filter(Boolean);
      const last = lines.pop();
      if (last === undefined) return { ok: false, error: "nothing to undo" };
      const { before } = JSON.parse(last) as { before: string };
      mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
      writeFileSync(path, before, { mode: 0o600 });
      writeFileSync(historyPath, lines.length ? `${lines.join("\n")}\n` : "", { mode: 0o600 });
      return { ok: true };
    },

    render() {
      const day = today();
      return list()
        .map((f) => `- ${f.key}: ${f.text}${f.reviewAfter && f.reviewAfter <= day ? ` (saved ${f.savedOn}; check it is still true)` : ""}`)
        .join("\n");
    },
  };
}
