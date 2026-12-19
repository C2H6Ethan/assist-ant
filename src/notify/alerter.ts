import type { Ways } from "./ways.ts";

export interface AlerterDeps {
  ways: Pick<Ways, "list" | "send">;
  /** Puts the alert where the owner can read it later (the Talk page). */
  keep: (text: string) => void;
  isKept: (text: string) => boolean;
}

/** Delivers a watch's alert. The copy is kept first, so it is not lost when sending fails; a failure is thrown so it is tried again. */
export function createAlerter(deps: AlerterDeps): (text: string, via?: string) => Promise<void> {
  return async (text, via) => {
    if (!deps.isKept(text)) deps.keep(text);
    if (deps.ways.list().length === 0) return;
    const sent = await deps.ways.send(text, { via, outside: true });
    if (!sent.ok) throw new Error(sent.error);
  };
}
