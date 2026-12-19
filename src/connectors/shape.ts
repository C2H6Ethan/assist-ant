import { scrubText } from "../secrets/scrub.ts";

const UNTRUSTED_FIELD_LIMIT = 500;
const SECRET_LOOKING_NAME = /key|pass(word|wd|phrase)?$|^pass|pwd|secret|token|credential|authoriz|cookie|session[_-]?(id|key|token)|private|signature/i;

/** Keep only the listed dot paths (`a.b`, `list[].name`). Everything else is dropped. */
export function keepFields(value: unknown, paths: string[]): unknown {
  if (Array.isArray(value)) return value.map((item) => keepFields(item, paths));
  const out: Record<string, unknown> = {};
  for (const path of paths) copyPath(value, out, path.split("."));
  return out;
}

function copyPath(source: unknown, target: Record<string, unknown>, parts: string[]): void {
  const [head, ...rest] = parts;
  if (head === undefined || typeof source !== "object" || source === null) return;
  const isList = head.endsWith("[]");
  const key = isList ? head.slice(0, -2) : head;
  const child = (source as Record<string, unknown>)[key];
  if (child === undefined) return;
  if (rest.length === 0) {
    target[key] = child;
  } else if (isList && Array.isArray(child)) {
    const list = (target[key] ??= child.map(() => ({}))) as Record<string, unknown>[];
    child.forEach((item, i) => copyPath(item, list[i] ?? {}, rest));
  } else {
    const nested = (target[key] ??= {}) as Record<string, unknown>;
    copyPath(child, nested, rest);
  }
}

/** Drop fields named like secrets and blank out secret values wherever they appear, in text or in keys. */
export function sanitize(value: unknown, forms: string[]): unknown {
  const scrub = (text: string) => scrubText(text, forms);
  if (typeof value === "string") return scrub(value);
  if (Array.isArray(value)) return value.map((item) => sanitize(item, forms));
  if (typeof value === "object" && value !== null) {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) {
      if (!SECRET_LOOKING_NAME.test(key)) out[scrub(key)] = sanitize(item, forms);
    }
    return out;
  }
  return value;
}

/** Walk a dot path; a list on the way is walked element by element, whether or not the path wrote `[]`. */
export function atPath(value: unknown, parts: string[], visit: (holder: Record<string, unknown>, key: string) => void): boolean {
  if (Array.isArray(value)) return value.map((item) => atPath(item, parts, visit)).some(Boolean);
  const [head, ...rest] = parts;
  if (head === undefined || typeof value !== "object" || value === null) return false;
  const key = head.endsWith("[]") ? head.slice(0, -2) : head;
  const record = value as Record<string, unknown>;
  if (!Object.hasOwn(record, key)) return false;
  if (rest.length === 0) {
    visit(record, key);
    return true;
  }
  return atPath(record[key], rest, visit);
}

/** Cut every string inside an untrusted value (text, list or object) to the limit. */
export function limitUntrusted(value: unknown): unknown {
  if (typeof value === "string") return value.length > UNTRUSTED_FIELD_LIMIT ? `${value.slice(0, UNTRUSTED_FIELD_LIMIT)}…` : value;
  if (Array.isArray(value)) return value.map(limitUntrusted);
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, limitUntrusted(v)]));
  }
  return value;
}
