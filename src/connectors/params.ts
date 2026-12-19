import type { ParamSpec } from "./manifest.ts";

export function paramList(params: Record<string, ParamSpec>): string {
  return Object.entries(params)
    .map(([name, spec]) => `${name}: ${describeParam(spec)}${spec.required ? ", required" : ""}`)
    .join("; ");
}

export type Checked = { ok: true; values: Record<string, string | number | boolean> } | { ok: false; error: string };

/** Check every parameter against the manifest. Nothing is sent unless all pass. */
export function validateParams(specs: Record<string, ParamSpec>, given: Record<string, unknown>): Checked {
  const values: Record<string, string | number | boolean> = {};
  for (const key of Object.keys(given)) {
    if (!Object.hasOwn(specs, key)) return { ok: false, error: `unknown parameter "${key}"; allowed: ${Object.keys(specs).join(", ")}` };
  }
  for (const [key, spec] of Object.entries(specs)) {
    const value = given[key];
    if (value === undefined) {
      if (spec.required) return { ok: false, error: `missing required parameter "${key}" (${describeParam(spec)})` };
      continue;
    }
    const problem = checkValue(spec, value);
    if (problem) return { ok: false, error: `parameter "${key}": ${problem}` };
    values[key] = value as string | number | boolean;
  }
  return { ok: true, values };
}

function describeParam(spec: ParamSpec): string {
  if (spec.type === "string" && spec.enum) return `one of ${spec.enum.join(", ")}`;
  return spec.type;
}

function checkValue(spec: ParamSpec, value: unknown): string | undefined {
  switch (spec.type) {
    case "integer":
      if (typeof value !== "number" || !Number.isInteger(value)) return "must be a whole number";
      if (spec.min !== undefined && value < spec.min) return `must be at least ${spec.min}`;
      if (spec.max !== undefined && value > spec.max) return `must be at most ${spec.max}`;
      return undefined;
    case "string":
      if (typeof value !== "string") return "must be text";
      if (spec.maxLength !== undefined && value.length > spec.maxLength) return `must be at most ${spec.maxLength} characters`;
      if (spec.enum && !spec.enum.includes(value)) return `must be one of ${spec.enum.join(", ")}`;
      // A value in the path may not be able to climb out of it.
      if (spec.in === "path" && (!/^[A-Za-z0-9._~-]+$/.test(value) || value === "." || value === "..")) {
        return "contains characters that are not allowed in a path";
      }
      return undefined;
    case "boolean":
      return typeof value === "boolean" ? undefined : "must be true or false";
  }
}

