/** A short single word such as a status or a quality name. Anything longer or with spaces could carry an instruction. */
const WORD = /^[A-Za-z0-9_-]{1,24}$/;

/** Keeps the shape of a result for the night log: numbers, booleans, and one-word strings. Free text is dropped. */
export function structuredOnly(value: unknown, depth = 0): unknown {
  if (typeof value === "number" || typeof value === "boolean" || value === null) return value;
  if (typeof value === "string") return WORD.test(value) ? value : undefined;
  if (depth >= 4) return undefined;
  if (Array.isArray(value)) return value.slice(0, 20).map((item) => structuredOnly(item, depth + 1)).filter((item) => item !== undefined);
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value).slice(0, 30)) {
      const kept = structuredOnly(item, depth + 1);
      if (kept !== undefined) out[key.slice(0, 40)] = kept;
    }
    return out;
  }
  return undefined;
}
