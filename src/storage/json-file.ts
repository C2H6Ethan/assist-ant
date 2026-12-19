import { existsSync, readFileSync, renameSync } from "node:fs";

/**
 * Reads a small JSON state file. A missing file gives the fallback. A damaged file is moved aside as `<name>.damaged`
 * (so the next write cannot destroy it) and also gives the fallback.
 */
export function readJson<T>(path: string, fallback: T): T {
  if (!existsSync(path)) return fallback;
  try {
    return JSON.parse(readFileSync(path, "utf8")) as T;
  } catch {
    try {
      renameSync(path, `${path}.damaged`);
    } catch {
      // Nothing more to do; the fallback is used either way.
    }
    return fallback;
  }
}

/**
 * One field of a small JSON state file, or undefined when the file is missing, damaged, or the field is not of the expected kind.
 * Unlike readJson it never moves a damaged file aside: for time stamps and switches a bad file just means "no value yet".
 */
export function readField<T>(path: string, key: string, isValid: (value: unknown) => value is T): T | undefined {
  if (!existsSync(path)) return undefined;
  try {
    const value = (JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown> | null)?.[key];
    return isValid(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

export const isNumber = (value: unknown): value is number => typeof value === "number";
export const isBoolean = (value: unknown): value is boolean => typeof value === "boolean";
export const isString = (value: unknown): value is string => typeof value === "string";
