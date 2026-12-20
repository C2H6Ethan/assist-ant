export type Condition =
  | { kind: "lt" | "lte" | "gt" | "gte"; value: number }
  | { kind: "eq" | "neq"; value: string | number | boolean }
  | { kind: "contains"; value: string }
  | { kind: "changed" }
  | { kind: "exists" };

/** A value short and plain enough to be said as it is: no spaces, links or punctuation that could make a sentence. */
export const WEB_WORD = /^[A-Za-z0-9_-]{1,24}$/;

export const FORBIDDEN_STEPS = new Set(["__proto__", "constructor", "prototype"]);

/** The value at a dotted path such as `item.price`, `records.0.status` or `name=sonarr.status` (the list item with that field). Undefined when any step is missing. */
export function extractPath(data: unknown, path: string): unknown {
  let current: unknown = data;
  for (const step of path.split(".")) {
    if (FORBIDDEN_STEPS.has(step) || current === null || typeof current !== "object") return undefined;
    const [field, wanted] = step.split("=");
    if (wanted !== undefined) {
      // By a field, not a position: a list such as containers is reordered when one is made again.
      current = Array.isArray(current) ? current.find((item) => item !== null && typeof item === "object" && Object.hasOwn(item, field!) && String((item as Record<string, unknown>)[field!]) === wanted) : undefined;
      if (current === undefined) return undefined;
      continue;
    }
    if (!Object.hasOwn(current, step)) return undefined;
    current = (current as Record<string, unknown>)[step];
  }
  return current;
}

/** Decides a condition by plain comparison. No model is involved. A string is never treated as a number. */
export function evaluate(condition: Condition, value: unknown, previous: unknown): { met: boolean } {
  if (value === undefined) return { met: false };
  switch (condition.kind) {
    case "exists":
      return { met: true };
    case "contains":
      return { met: typeof value === "string" && value.toLowerCase().includes(condition.value.toLowerCase()) };
    case "changed":
      return { met: previous !== undefined && previous !== value };
    case "eq":
      return { met: value === condition.value };
    case "neq":
      return { met: value !== condition.value };
    default: {
      if (typeof value !== "number") return { met: false };
      const limit = condition.value;
      return { met: condition.kind === "lt" ? value < limit : condition.kind === "lte" ? value <= limit : condition.kind === "gt" ? value > limit : value >= limit };
    }
  }
}
