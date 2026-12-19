import { existsSync, readFileSync } from "node:fs";
import { writeAtomic } from "../storage/atomic-file.ts";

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
    try {
      const value = (JSON.parse(readFileSync(path, "utf8")) as { strictMode?: unknown } | null)?.strictMode;
      if (typeof value === "boolean") return value;
    } catch {
      // fall through to the safe side
    }
    writeAtomic(path, JSON.stringify({ strictMode: true })); // so the next start does not find "no file" and quietly go back to off
    return true;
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
