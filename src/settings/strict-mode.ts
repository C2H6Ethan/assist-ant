import { existsSync } from "node:fs";
import { writeAtomic } from "../storage/atomic-file.ts";
import { readJson } from "../storage/json-file.ts";

export interface StrictMode {
  isOn(): boolean;
  set(on: boolean): void;
  /** Called after a real change, not when the value stays the same. */
  onChange(listener: (on: boolean) => void): void;
}

/**
 * The owner's strict mode switch (ADR 0013), kept in a small file so it survives a restart.
 * No file means off. A file that cannot be read or says something unexpected means on, the safer side.
 */
export function createStrictMode(path: string): StrictMode {
  const listeners: ((on: boolean) => void)[] = [];
  const read = (): boolean => {
    if (!existsSync(path)) return false;
    const value = readJson<{ strictMode?: unknown }>(path, { strictMode: true }).strictMode;
    return typeof value === "boolean" ? value : true;
  };
  let on = read();
  return {
    isOn: () => on,
    set(next) {
      if (next === on) return;
      writeAtomic(path, JSON.stringify({ strictMode: next }));
      on = next;
      for (const listener of listeners) listener(next);
    },
    onChange: (listener) => void listeners.push(listener),
  };
}
