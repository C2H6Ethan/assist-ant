import { squash } from "../text/squash.ts";
import { evaluate, extractPath } from "./evaluate.ts";
import { ONCE_FOR_MINUTES, type ReadTarget, type Watch, type WatchStore } from "./store.ts";
import type { WebValue } from "./web-value.ts";

type ReadAnswer = { ok: true; data: unknown; tainted: boolean } | { ok: false; error: string };

export interface WatchRunner {
  /** Runs the jobs that are due. Safe to call often. */
  tick(): Promise<void>;
}

const MAX_SHOWN = 60;
const MS_PER_MINUTE = 60_000;
/** After this many failed reads in a row the owner is told once that the watch does not work. */
const FAILURES_BEFORE_BROKEN = 3;
const WORD = /^[A-Za-z0-9_.-]{1,24}$/;

/** The value as shown to the owner: one line, short. Page text can be long or hold line breaks, and it is never given to a model. */
const shown = (value: unknown): string => squash(String(value)).slice(0, MAX_SHOWN);
/** Page text made harmless to read: no clickable link and no mention. */
const defanged = (text: string): string => text.replace(/\./g, "[.]").replace(/@/g, "(at)").replace(/:\/\//g, "[://]");

/** The notice for a met condition. A number or a short word is shown plainly; anything else is page text and says so. */
function metNotice(name: string, value: unknown): string {
  const text = shown(value);
  const plain = typeof value === "number" || typeof value === "boolean" || (typeof value === "string" && WORD.test(value));
  return plain ? `Watch "${name}": the condition is met (${text}).` : `Watch "${name}": the condition is met. Page text, not from me: «${defanged(text)}»`;
}

/**
 * Checks stored watches with plain code: one read, one path, one comparison. The result goes only to the owner, as text built here.
 * A watch can never start a write. A model is not called at all on a run.
 */
export function createWatchRunner(deps: {
  store: WatchStore;
  now: () => number;
  read: (call: ReadTarget) => Promise<ReadAnswer>;
  /** How web watches are checked. Without it, or while not ready, they wait. */
  web?: { ready(): boolean; value: (instruction: string) => Promise<WebValue> };
  /** `via` is the way chosen for the watch. */
  notify: (text: string, via?: string) => Promise<void>;
  /** Reads allowed per day across all watches (the daily budget). */
  maxReadsPerDay: number;
}): WatchRunner {
  const due = (w: Watch, at: number): boolean => w.lastRunAt === undefined || at - w.lastRunAt >= w.everyMinutes * MS_PER_MINUTE;
  const stillThere = (id: string): boolean => deps.store.list().some((w) => w.id === id);
  let capNoticeDay: number | undefined;

  /** `at` is when this tick started: using it, not the time the read ended, keeps a 15-minute watch at 15 minutes. */
  const run = async (w: Watch, at: number): Promise<void> => {
    if (w.once && at - Date.parse(w.createdAt) >= ONCE_FOR_MINUTES * MS_PER_MINUTE) {
      await deps.notify(`Watch "${w.name}": I gave up after ${ONCE_FOR_MINUTES / 60} hours, without seeing it happen. Ask me to look at it.`, w.via);
      deps.store.delete(w.id);
      return;
    }
    deps.store.countRead();
    // Noted before the run: nothing that goes wrong afterwards, such as a message that cannot be sent, may repeat it before it is due.
    deps.store.update(w.id, { lastRunAt: at });
    const target = w.target;
    let answer: ReadAnswer;
    if ("web" in target) {
      const found = await deps.web!.value(target.web);
      if (!found.ok && found.interrupted) return deps.store.update(w.id, { lastRunAt: w.lastRunAt ?? 0 });
      answer = found.ok ? { ok: true, data: { value: found.value }, tainted: true } : { ok: false, error: "no value" };
    } else answer = await deps.read(target);
    if (!stillThere(w.id)) return; // deleted while the read was running
    if (!answer.ok) {
      const failures = (w.failures ?? 0) + 1;
      // What is waited for is often down meanwhile, so a watch that tells once just keeps trying until its time is up.
      const broken = !w.once && failures >= FAILURES_BEFORE_BROKEN && w.state !== "broken";
      deps.store.update(w.id, { lastRunAt: at, failures });
      // Marked broken only once the owner was told, so a notice that could not be sent is sent later.
      if (!broken) return;
      await deps.notify(`Watch "${w.name}" cannot read its source any more. Tell me what to look at, or delete it.`, w.via);
      deps.store.update(w.id, { state: "broken" });
      return;
    }
    const value = extractPath(answer.data, "web" in target ? "value" : w.path);
    // For "exists", a missing value is the normal state until it appears.
    if ((value === undefined || value === null || value === "") && w.condition.kind === "exists") return deps.store.update(w.id, { lastRunAt: at, state: "not_met", failures: 0 });
    if (value === undefined) {
      if (w.once) return deps.store.update(w.id, { lastRunAt: at, state: "not_met", failures: 0 });
      if (w.state !== "broken") await deps.notify(`Watch "${w.name}" no longer works: the answer has no ${w.path}. Tell me what to look at, or delete it.`, w.via);
      deps.store.update(w.id, { lastRunAt: at, state: "broken", failures: 0 });
      return;
    }
    // An object or list is compared by its shortened JSON text, so 'changed' also works on it.
    const comparable = typeof value === "string" || typeof value === "number" || typeof value === "boolean" ? value : shown(JSON.stringify(value));
    const { met } = evaluate(w.condition, comparable, w.lastValue);
    // Said once when the condition turns true, and again each time a 'changed' watch sees a change.
    // The state is saved only after the message went out, so a failed send is tried again next time.
    if (met && (w.state !== "met" || w.condition.kind === "changed")) await deps.notify(metNotice(w.name, comparable), w.via);
    // A web watch cannot be tried before it is approved, so its first answer is shown: the owner sees it works.
    else if ("web" in target && w.lastValue === undefined) await deps.notify(`Watch "${w.name}": first check done, the web page says ${shown(value)}.`, w.via);
    if (met && w.once) return void deps.store.delete(w.id);
    deps.store.update(w.id, { lastRunAt: at, state: met ? "met" : "not_met", lastValue: comparable, failures: 0 });
  };

  const runDue = async (): Promise<void> => {
    const at = deps.now();
    let webRan = false; // one web run per tick: each takes a while, and the owner must not have to wait behind a queue of them
    for (const w of deps.store.list().filter((x) => due(x, at))) {
      if ("web" in w.target) {
        if (webRan || deps.web?.ready() !== true) continue;
        webRan = true;
      }
      if (deps.store.readsToday() >= deps.maxReadsPerDay) {
        const day = new Date(at).getDate();
        if (capNoticeDay !== day) {
          capNoticeDay = day;
          await deps.notify("Watches have used up today's reads, so the rest wait until tomorrow.").catch(() => {});
        }
        return;
      }
      await run(w, at).catch(() => {});
    }
  };

  let ticking = false;
  return {
    async tick() {
      // A slow read must not overlap the next tick: two runs would write the same file.
      if (ticking) return;
      ticking = true;
      try {
        await runDue();
      } finally {
        ticking = false;
      }
    },
  };
}
