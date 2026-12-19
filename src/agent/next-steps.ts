import type { NextStep } from "../core/channel.ts";

/** The pages the current answer should lead to. Tools add them; the core takes them with the reply. */
export function createNextSteps() {
  const found = new Map<string, NextStep>();
  return {
    add: (step: NextStep): void => void found.set(step.path, step),
    take(): NextStep[] {
      const all = [...found.values()];
      found.clear();
      return all;
    },
  };
}

const about = (page: "setup" | "detail", connector: string): `/${string}` => `/connectors/${page}?app=${encodeURIComponent(connector)}`;

export const setUpStep = (id: string, name: string): NextStep => ({ label: `Set up ${name}`, path: about("setup", id) });
export const checkKeyStep = (id: string): NextStep => ({ label: "Check the key", path: about("detail", id) });
export const REVIEW_STEP: NextStep = { label: "Review the change", path: "/needs-your-ok" };
