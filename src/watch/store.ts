import { randomBytes } from "node:crypto";
import { writeAtomic } from "../storage/atomic-file.ts";
import { readJson } from "../storage/json-file.ts";
import { squash } from "../text/squash.ts";
import { FORBIDDEN_STEPS, WEB_WORD, type Condition } from "./evaluate.ts";

export type WatchState = "unknown" | "met" | "not_met" | "broken";

export type ReadTarget = { connector: string; op: string; params: Record<string, unknown> };
/** What the web agent is asked to find out. */
export type WebTarget = { web: string };

export interface NewWatch {
  name: string;
  target: ReadTarget | WebTarget;
  /** Dotted path into the read result, found once by the model and then checked by code. */
  path: string;
  condition: Condition;
  everyMinutes: number;
  /** The way to reach the owner with it. Left out: the usual one. */
  via?: string;
  /** Tell once and be gone: checks every minute, and gives up after `ONCE_FOR_MINUTES`. */
  once?: boolean;
}
export interface Watch extends NewWatch {
  id: string;
  createdAt: string;
  lastRunAt?: number;
  lastValue?: string | number | boolean;
  /** Reads that failed in a row. */
  failures?: number;
  state: WatchState;
}

export interface WatchStore {
  list(): Watch[];
  add(watch: NewWatch): { ok: true; id: string } | { ok: false; error: string };
  delete(id: string): { ok: true } | { ok: false; error: string };
  /** Used by the runner after a run. */
  update(id: string, patch: Partial<Pick<Watch, "lastRunAt" | "lastValue" | "state" | "failures">>): void;
  /** Reads made today (local day), for the daily cap. */
  readsToday(): number;
  countRead(): void;
}

/** How a watch stands, in words for the owner and the model. */
export const STATE_WORDS: Record<WatchState, string> = {
  unknown: "running, not checked yet",
  met: "running, the condition is met",
  not_met: "running, the condition is not met yet",
  broken: "not working",
};

export const MAX_WATCHES = 10;
export const MIN_INTERVAL_MINUTES = 15;
/** How long a watch that tells once keeps trying. */
export const ONCE_FOR_MINUTES = 120;
export const MAX_INTERVAL_MINUTES = 7 * 24 * 60;
/** A web check costs a model run, so at most one a day. */
export const MIN_WEB_INTERVAL_MINUTES = 24 * 60;
export const MAX_WEB_INSTRUCTION = 500;
const STEP = "[A-Za-z0-9_]+(=[A-Za-z0-9_-]+)?";
const PATH = new RegExp(`^${STEP}(\\.${STEP})*$`);

interface FileShape {
  watches: Watch[];
  usage: { day: string; reads: number };
}

/** The local calendar day, so the daily budget restarts at the owner's midnight, like the other jobs. */
const dayOf = (ms: number): string => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

/** Checks a new watch. Returns an error sentence or undefined. Also used again when a confirmed watch is created. */
export function checkWatch(w: NewWatch): string | undefined {
  if (squash(w.name) === "" || w.name.length > 60) return "the name must be 1 to 60 characters";
  if (!("web" in w.target) && (!PATH.test(w.path) || w.path.split(".").some((s) => FORBIDDEN_STEPS.has(s)) || w.path.length > 120)) return "the path must be keys and positions joined by dots, such as item.price";
  if (!Number.isInteger(w.everyMinutes) || w.everyMinutes < (w.once ? 1 : MIN_INTERVAL_MINUTES)) return `a watch checks at most every ${MIN_INTERVAL_MINUTES} minutes`;
  if (w.everyMinutes > MAX_INTERVAL_MINUTES) return "a watch checks at least once a week";
  const c = w.condition;
  if ((c.kind === "lt" || c.kind === "lte" || c.kind === "gt" || c.kind === "gte") && typeof c.value !== "number") return "this condition needs a number";
  if ((c.kind === "eq" || c.kind === "neq") && !["string", "number", "boolean"].includes(typeof c.value)) return "this condition needs a value";
  if (c.kind === "contains" && (typeof c.value !== "string" || c.value.trim() === "" || c.value.length > 60)) return "this condition needs a text of 1 to 60 characters";
  if ("web" in w.target) {
    if (w.once || c.kind === "contains") return "a web watch cannot do that";
    if (w.target.web.trim() === "" || w.target.web.length > MAX_WEB_INSTRUCTION) return `say what to find out in 1 to ${MAX_WEB_INSTRUCTION} characters`;
    if (w.everyMinutes < MIN_WEB_INTERVAL_MINUTES) return "a web page is checked at most once a day";
    if (c.kind === "exists") return "a web watch needs a value to compare, or 'changed'";
    if ((c.kind === "eq" || c.kind === "neq") && typeof c.value !== "number" && !(typeof c.value === "string" && WEB_WORD.test(c.value))) return "a web watch compares with a number or a single word, such as yes or sold_out";
  } else if (!w.target.connector || !w.target.op) return "the watch needs a connector and a read operation";
  return undefined;
}

/** Stored jobs: data only (what to read, where to look, when it counts). Nothing here is code (design S14). */
export function createWatchStore(path: string, options: { now?: () => number } = {}): WatchStore {
  const now = options.now ?? Date.now;
  const load = (): FileShape => {
    const empty: FileShape = { watches: [], usage: { day: dayOf(now()), reads: 0 } };
    const parsed = readJson<Partial<FileShape>>(path, empty);
    return { watches: Array.isArray(parsed.watches) ? parsed.watches : [], usage: parsed.usage ?? empty.usage };
  };
  const save = (file: FileShape): void => writeAtomic(path, JSON.stringify(file, null, 2));

  return {
    list: () => load().watches,

    add(input) {
      const error = checkWatch(input);
      if (error) return { ok: false, error };
      const file = load();
      if (file.watches.length >= MAX_WATCHES) return { ok: false, error: `there is room for ${MAX_WATCHES} watches; delete one first` };
      const id = `w${randomBytes(3).toString("hex")}`;
      file.watches.push({ ...input, name: squash(input.name), id, createdAt: new Date(now()).toISOString(), state: "unknown" });
      save(file);
      return { ok: true, id };
    },

    delete(id) {
      const file = load();
      if (!file.watches.some((w) => w.id === id)) return { ok: false, error: "no watch has that id" };
      save({ ...file, watches: file.watches.filter((w) => w.id !== id) });
      return { ok: true };
    },

    update(id, patch) {
      const file = load();
      const watch = file.watches.find((w) => w.id === id);
      if (!watch) return;
      Object.assign(watch, patch);
      save(file);
    },

    readsToday() {
      const { usage } = load();
      return usage.day === dayOf(now()) ? usage.reads : 0;
    },

    countRead() {
      const file = load();
      file.usage = file.usage.day === dayOf(now()) ? { day: file.usage.day, reads: file.usage.reads + 1 } : { day: dayOf(now()), reads: 1 };
      save(file);
    },
  };
}
