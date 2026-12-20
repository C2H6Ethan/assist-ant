import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { ChangeRecorder } from "../audit/changes.ts";
import { writeAtomic } from "../storage/atomic-file.ts";
import { squash } from "../text/squash.ts";
import { looksLikeSecret } from "../secrets/guard.ts";

export type SkillOrigin = "learned" | "authored";

export interface SkillMeta {
  name: string;
  description: string;
  origin: SkillOrigin;
  /** The day a learned skill was last written, YYYY-MM-DD. */
  updatedOn?: string;
}
export interface Skill extends SkillMeta {
  body: string;
}
export interface NewSkill {
  name: string;
  description: string;
  body: string;
  /** Evidence references issued in this session, or owner quotes. The tool checks them; the store needs at least one. */
  evidence: string[];
}

export type SkillResult = { ok: true; replaced: boolean } | { ok: false; error: string };

export interface SkillStore {
  list(): SkillMeta[];
  read(name: string): Skill | undefined;
  save(skill: NewSkill): SkillResult;
  delete(name: string): { ok: true } | { ok: false; error: string };
  undo(): { ok: true; summary: string } | { ok: false; error: string };
  /** What `undo` would do right now, in plain words, or undefined when there is nothing to undo. */
  peek(): string | undefined;
  /** Milliseconds since the epoch of the latest change that `undo` could reverse. */
  lastChangeAt(): number | undefined;
  /** One line per skill, sorted by name, for the system prompt. "" when there are none. */
  renderIndex(): string;
}

export interface SkillStoreOptions {
  /** The folder only our code writes. */
  learnedDir: string;
  /** Read-only skills written by the developer or the owner. Optional. */
  authoredDir?: string;
  /** Names that belong to something else, such as installed connectors. */
  reservedNames?: () => string[];
  now?: () => number;
  /** Told after every successful save, delete or undo. */
  onChange?: ChangeRecorder;
  /** How many learned skills may exist. */
  maxLearned?: number;
}

const NAME = /^[a-z0-9][a-z0-9-]{0,63}$/;
const MAX_DESCRIPTION = 200;
const MAX_LEARNED_BODY = 4096;
const MAX_AUTHORED_BODY = 16384;
const DEFAULT_MAX_LEARNED = 40;
const MAX_VERSIONS = 10;
const MAX_HISTORY = 100;
const KEYS = new Set(["name", "description", "origin", "updated", "version", "evidence"]);

interface Parsed extends Skill {
  version: number;
}

/** Strict reader: any unknown key, a wrong origin or a name that differs from the file name makes the file ignored. */
function parseFile(text: string, fileName: string, origin: SkillOrigin): Parsed | undefined {
  if (!text.startsWith("---\n")) return undefined;
  const end = text.indexOf("\n---\n", 4);
  if (end < 0) return undefined;
  const fields = new Map<string, string>();
  for (const line of text.slice(4, end).split("\n")) {
    const colon = line.indexOf(":");
    if (colon < 1) return undefined;
    const key = line.slice(0, colon).trim();
    if (!KEYS.has(key) || fields.has(key)) return undefined;
    fields.set(key, line.slice(colon + 1).trim());
  }
  const name = fields.get("name");
  const description = fields.get("description");
  const body = text.slice(end + 5).replace(/\n$/, "");
  if (!name || !description || name !== fileName.replace(/\.md$/, "") || !NAME.test(name)) return undefined;
  if (fields.get("origin") !== origin || description.length > MAX_DESCRIPTION) return undefined;
  if (body.length > (origin === "learned" ? MAX_LEARNED_BODY : MAX_AUTHORED_BODY)) return undefined;
  const updated = fields.get("updated");
  return { name, description, origin, body, version: Number(fields.get("version") ?? 1) || 1, ...(updated ? { updatedOn: updated } : {}) };
}

/** Skills as plain files. Learned ones are written by our code only; authored ones are only read (ADR 0009). */
export function createSkillStore(options: SkillStoreOptions): SkillStore {
  const now = options.now ?? Date.now;
  const MAX_LEARNED = options.maxLearned ?? DEFAULT_MAX_LEARNED;
  const historyPath = join(options.learnedDir, "..", "skill-history.jsonl");
  const pathOf = (name: string) => join(options.learnedDir, `${name}.md`);
  const today = () => new Date(now()).toISOString().slice(0, 10);

  const readDir = (dir: string | undefined, origin: SkillOrigin): Parsed[] => {
    if (!dir || !existsSync(dir)) return [];
    return readdirSync(dir)
      .filter((file) => file.endsWith(".md"))
      .flatMap((file) => parseFile(readFileSync(join(dir, file), "utf8"), file, origin) ?? []);
  };
  const authored = () => readDir(options.authoredDir, "authored");
  const learned = () => readDir(options.learnedDir, "learned");
  const all = (): Parsed[] => [...authored(), ...learned()].sort((a, b) => a.name.localeCompare(b.name));

  const readRaw = (name: string): string | null => (existsSync(pathOf(name)) ? readFileSync(pathOf(name), "utf8") : null);
  type Entry = { at: string; name: string; before: string | null };
  /** The history, without damaged lines (a damaged line must not break undo). */
  const history = (): Entry[] =>
    existsSync(historyPath)
      ? readFileSync(historyPath, "utf8")
          .split("\n")
          .filter(Boolean)
          .flatMap((line) => {
            try {
              const e = JSON.parse(line) as Partial<Entry>;
              return typeof e.at === "string" && typeof e.name === "string" && (typeof e.before === "string" || e.before === null) ? [e as Entry] : [];
            } catch {
              return [];
            }
          })
      : [];
  const describeUndo = (entry: Entry): string =>
    entry.before === null
      ? `removed the skill ${entry.name}`
      : readRaw(entry.name) === null
        ? `brought back the skill ${entry.name}`
        : `restored the earlier text of the skill ${entry.name}`;
  const writeHistory = (entries: Entry[]): void => {
    writeAtomic(historyPath, entries.length ? `${entries.map((e) => JSON.stringify(e)).join("\n")}\n` : "");
  };
  const remember = (name: string): void => {
    mkdirSync(options.learnedDir, { recursive: true, mode: 0o700 });
    appendFileSync(historyPath, `${JSON.stringify({ at: new Date(now()).toISOString(), name, before: readRaw(name) })}\n`, { mode: 0o600 });
    // Ten versions per skill and a hundred in all.
    let entries = history();
    const seen = new Map<string, number>();
    entries = entries.reverse().filter((e) => {
      const n = (seen.get(e.name) ?? 0) + 1;
      seen.set(e.name, n);
      return n <= MAX_VERSIONS;
    }).reverse();
    writeHistory(entries.slice(-MAX_HISTORY));
  };

  const taken = (name: string): boolean => authored().some((s) => s.name === name) || (options.reservedNames?.() ?? []).includes(name);

  return {
    list: () => all().map(({ name, description, origin, updatedOn }) => ({ name, description, origin, ...(updatedOn ? { updatedOn } : {}) })),

    read(name) {
      const found = all().find((s) => s.name === name);
      return found ? { name: found.name, description: found.description, origin: found.origin, body: found.body } : undefined;
    },

    save(skill) {
      const description = squash(skill.description).replace(/\p{C}/gu, "");
      if (!NAME.test(skill.name)) return { ok: false, error: "the name must be lowercase letters, digits and hyphens, at most 64 characters" };
      if (taken(skill.name)) return { ok: false, error: "that name belongs to a connector or a skill written by hand; choose another" };
      if (description === "" || description.length > MAX_DESCRIPTION) return { ok: false, error: `the description must be 1 to ${MAX_DESCRIPTION} characters` };
      if (skill.body.trim() === "") return { ok: false, error: "the skill is empty" };
      if (skill.body.length > MAX_LEARNED_BODY) return { ok: false, error: `a skill is at most ${MAX_LEARNED_BODY} characters` };
      if (skill.body.split("\n").some((line) => line.trim() === "---")) return { ok: false, error: "a line of three dashes is not allowed in a skill" };
      if (skill.evidence.length === 0) return { ok: false, error: "a skill needs evidence" };
      if (looksLikeSecret(`${skill.body} ${description} ${skill.evidence.join(" ")}`)) return { ok: false, error: "that looks like a password or key; it is not saved" };
      const existing = learned().find((s) => s.name === skill.name);
      if (!existing && learned().length >= MAX_LEARNED) return { ok: false, error: `there is room for ${MAX_LEARNED} learned skills; delete one first` };
      remember(skill.name);
      const head = [
        `name: ${skill.name}`,
        `description: ${description}`,
        "origin: learned",
        `updated: ${today()}`,
        `version: ${(existing?.version ?? 0) + 1}`,
        `evidence: ${JSON.stringify(skill.evidence.map((e) => squash(e).slice(0, 200)))}`,
      ].join("\n");
      writeAtomic(pathOf(skill.name), `---\n${head}\n---\n${skill.body.replace(/\s+$/, "")}\n`);
      options.onChange?.({ kind: existing ? "skill_changed" : "skill_saved", name: skill.name });
      return { ok: true, replaced: existing !== undefined };
    },

    delete(name) {
      if (!learned().some((s) => s.name === name)) return { ok: false, error: "no learned skill has that name" };
      remember(name);
      rmSync(pathOf(name));
      options.onChange?.({ kind: "skill_deleted", name });
      return { ok: true };
    },

    undo() {
      const entries = history();
      const last = entries.pop();
      if (!last) return { ok: false, error: "nothing to undo" };
      const summary = describeUndo(last);
      if (last.before === null) rmSync(pathOf(last.name), { force: true });
      else writeAtomic(pathOf(last.name), last.before);
      writeHistory(entries);
      options.onChange?.({ kind: "undone", name: last.name });
      return { ok: true, summary };
    },

    peek() {
      const last = history().at(-1);
      return last ? describeUndo(last) : undefined;
    },

    lastChangeAt() {
      const last = history().at(-1);
      return last ? Date.parse(last.at) : undefined;
    },

    renderIndex: () => all().map((s) => `- ${s.name}: ${JSON.stringify(s.description)}`).join("\n"),
  };
}
