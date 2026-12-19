import type { AgentRunner } from "../core/agent-runner.ts";
import { WEB_WORD } from "./evaluate.ts";

export type WebValue = { ok: true; value: number | string } | { ok: false; interrupted?: true };

const TIMEOUT_MS = 120_000;
const NUMBER = /^-?\d{1,15}(\.\d{1,10})?$/;

/**
 * Asks the web agent for one value. Only a number or a single short word is taken from its answer, so a page can never
 * put a sentence, a link or an instruction into what the owner is told.
 */
export function createWebValue(runner: Pick<AgentRunner, "run">, ownerBusy: () => AbortSignal = () => new AbortController().signal): (instruction: string) => Promise<WebValue> {
  return async (instruction) => {
    const prompt = `${instruction}\n\nEnd your answer with exactly one line "VALUE: x", where x is a number without currency or thousands separators, or a single word such as yes, no or sold_out. If you cannot find it, write "VALUE: unknown".`;
    const stop = ownerBusy(); // an owner request wins over a check, as it does over the night job
    try {
      const result = await runner.run({ profile: "web", prompt, signal: AbortSignal.any([stop, AbortSignal.timeout(TIMEOUT_MS)]) });
      if (stop.aborted) return { ok: false, interrupted: true };
      if (result.error) return { ok: false };
      const found = [...result.text.matchAll(/^VALUE:[ \t]*(.+?)[ \t]*$/gm)].at(-1)?.[1];
      if (found === undefined || found.toLowerCase() === "unknown") return { ok: false };
      if (NUMBER.test(found)) return { ok: true, value: Number(found) };
      return WEB_WORD.test(found) ? { ok: true, value: found } : { ok: false };
    } catch {
      return stop.aborted ? { ok: false, interrupted: true } : { ok: false };
    }
  };
}
