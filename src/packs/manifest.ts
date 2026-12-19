import { z } from "zod";

const name = z.string().regex(/^[a-z][a-z0-9_]{0,39}$/, "lowercase letters, digits and _");

/** Letters, digits and _, starting with a letter: used for secret names and for parameter names (APIs use camelCase). */
const secretName = z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,39}$/, "letters, digits and _");

// A header name that cannot be used to break the request: no Host, length or connection headers.
const headerName = z
  .string()
  .regex(/^[A-Za-z][A-Za-z0-9-]{0,63}$/, "letters, digits and -")
  .refine((n) => !["host", "content-length", "transfer-encoding", "connection", "upgrade", "te", "trailer"].includes(n.toLowerCase()), "this header may not be set");

const param = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("integer"),
    in: z.enum(["path", "query"]),
    required: z.boolean().optional(),
    min: z.number().int().optional(),
    max: z.number().int().optional(),
  }),
  z.strictObject({
    type: z.literal("string"),
    in: z.enum(["path", "query"]),
    required: z.boolean().optional(),
    maxLength: z.number().int().positive().max(1000).optional(),
    enum: z.array(z.string()).min(1).optional(),
  }),
  z.strictObject({
    type: z.literal("boolean"),
    in: z.literal("query"),
    required: z.boolean().optional(),
  }),
]);

const readOperation = z.strictObject({
  id: name,
  description: z.string().min(1).max(200),
  method: z.literal("GET"),
  // Never "//": a path that starts with two slashes names another host.
  path: z.string().regex(/^\/(?!\/)[A-Za-z0-9_\-./{}]*$/, "a path starting with a single /"),
  params: z.record(secretName, param),
  /** Response fields to keep: dot paths, `[]` walks an array. Everything else is dropped. */
  keep: z.array(z.string().min(1)).min(1),
  /** Kept fields that hold free text from outside. Returning one taints the session. */
  untrusted: z.array(z.string().min(1)),
});

const auth = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("none") }),
  z.strictObject({ type: z.literal("header"), name: headerName, secret: secretName }),
  z.strictObject({ type: z.literal("bearer"), secret: secretName }),
]);

export const manifestSchema = z.strictObject({
  id: name,
  version: z.number().int().positive(),
  title: z.string().min(1).max(80),
  /** Secret names this pack needs. Each is bound to the pack's host only. */
  secrets: z.array(secretName),
  auth,
  reads: z.array(readOperation).min(1),
});

export type Manifest = z.infer<typeof manifestSchema>;
export type ReadOperation = Manifest["reads"][number];
export type ParamSpec = z.infer<typeof param>;

export type ParseResult = { ok: true; manifest: Manifest } | { ok: false; errors: string[] };

/** Check a manifest against the schema, plus the rules a schema cannot say. */
export function parseManifest(input: unknown): ParseResult {
  const parsed = manifestSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, errors: parsed.error.issues.map((i) => `${i.path.join(".") || "manifest"}: ${i.message}`) };
  }
  const errors = rulesSchemaCannotSay(parsed.data);
  return errors.length > 0 ? { ok: false, errors } : { ok: true, manifest: parsed.data };
}

function rulesSchemaCannotSay(m: Manifest): string[] {
  const errors: string[] = [];
  if (m.auth.type !== "none" && !m.secrets.includes(m.auth.secret)) {
    errors.push(`auth.secret: "${m.auth.secret}" is not listed in secrets`);
  }
  const seen = new Set<string>();
  for (const op of m.reads) {
    if (seen.has(op.id)) errors.push(`reads.${op.id}: duplicate operation id`);
    seen.add(op.id);
    if (op.path.split("/").some((segment) => segment === ".." || segment === ".")) {
      errors.push(`reads.${op.id}: path must not contain "." or ".." segments`);
    }
    const placeholders = [...op.path.matchAll(/\{([^}]*)\}/g)].map((x) => x[1]);
    const pathParams = Object.entries(op.params).filter(([, p]) => p.in === "path").map(([k]) => k);
    for (const ph of placeholders) {
      if (ph === undefined || !pathParams.includes(ph)) errors.push(`reads.${op.id}: {${ph}} has no path parameter`);
    }
    for (const key of pathParams) {
      if (!placeholders.includes(key)) errors.push(`reads.${op.id}: path parameter "${key}" is not in the path`);
    }
  }
  return errors;
}
