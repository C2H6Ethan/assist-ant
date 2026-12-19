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
