import { z } from "zod";
import { phraseKinds } from "../confirm/phrases.ts";
import { validateParams } from "./params.ts";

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
    in: z.enum(["path", "query", "body"]),
    required: z.boolean().optional(),
    min: z.number().int().optional(),
    max: z.number().int().optional(),
  }),
  z.strictObject({
    type: z.literal("string"),
    in: z.enum(["path", "query", "body"]),
    required: z.boolean().optional(),
    maxLength: z.number().int().positive().max(1000).optional(),
    enum: z.array(z.string()).min(1).optional(),
  }),
  z.strictObject({
    type: z.literal("boolean"),
    in: z.enum(["query", "body"]),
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
  /** Harmless values to try this look-up with, when it needs some. */
  example: z.record(secretName, z.union([z.string(), z.number(), z.boolean()])).optional(),
  /** Kept fields that hold free text from outside. Returning one taints the session. */
  untrusted: z.array(z.string().min(1)),
  /** For an answer that is a list: keep only the entries whose top-level text field starts with one of the prefixes (such as Home Assistant's `light.`). */
  filter: z.strictObject({ field: secretName, prefixes: z.array(z.string().min(1).max(40)).min(1).max(10) }).optional(),
});

const primitive = z.union([z.string(), z.number(), z.boolean()]);


const check = z.discriminatedUnion("kind", [
  // The parameter must be one of the values a read operation returns right now.
  z.strictObject({
    kind: z.literal("oneOf"),
    param: secretName,
    read: name,
    readParams: z.record(secretName, z.string()).optional(),
    valuePath: z.string().min(1),
    labelPath: z.string().min(1),
  }),
  // A value taken from a read operation (such as a title) for the body and the confirmationText.
  z.strictObject({
    kind: z.literal("fill"),
    name: secretName,
    read: name,
    readParams: z.record(secretName, z.string()).optional(),
    path: z.string().min(1),
    /** Also send the value in the request body, under this name. */
    intoBody: z.boolean().optional(),
  }),
]);

const writeOperation = z.strictObject({
  id: name,
  description: z.string().min(1).max(200),
  method: z.enum(["POST", "PUT", "DELETE"]),
  path: z.string().regex(/^\/(?!\/)[A-Za-z0-9_\-./{}]*$/, "a path starting with a single /"),
  params: z.record(secretName, param),
  /** Values the model cannot change (such as `deleteFiles`). Always sent as written here. */
  fixed: z
    .strictObject({
      query: z.record(secretName, primitive).optional(),
      body: z.record(secretName, z.union([primitive, z.record(z.string(), primitive)])).optional(),
    })
    .default({}),
  checks: z.array(check).default([]),
  /** What will happen, to be read aloud after "I will". `{param}`, `{param.label}` and `{fillName}`. */
  confirmationText: z.string().min(1).max(300),
  risk: z.union([z.literal(1), z.literal(2)]),
  destructive: z.boolean().optional(),
  /** A DELETE that can be undone (it keeps the data). Without this, a DELETE must be destructive. */
  reversible: z.boolean().optional(),
  phraseKind: z.enum(phraseKinds).optional(),
  /** Set on an action that sends a message: the parameter that holds the text. Everything else is fixed, so nobody but the owner's choice receives it. */
  sends: z.string().optional(),
});

const auth = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("none") }),
  z.strictObject({ type: z.literal("header"), name: headerName, secret: secretName }),
  z.strictObject({ type: z.literal("bearer"), secret: secretName }),
  /** For services that carry the key in the address: a path holds it as `{secretName}`. */
  z.strictObject({ type: z.literal("path"), secret: secretName }),
]);

/** A value the owner types at set-up that is no secret, such as where messages go. Paths and fixed values use it as `{name}`. */
const asked = z.strictObject({ name, label: z.string().min(1).max(40), help: z.string().min(1).max(200) });

export const manifestSchema = z.strictObject({
  id: name,
  version: z.number().int().positive(),
  title: z.string().min(1).max(80),
  /** The short name and one plain sentence the Dashboard shows when the owner picks an app. */
  name: z.string().min(1).max(30).optional(),
  summary: z.string().min(1).max(120).optional(),
  /** Where in the app to find the key, and an example of its address: shown on the set-up page. */
  keyHelp: z.string().min(1).max(200).optional(),
  exampleAddress: z.string().min(1).max(80).optional(),
  /** Secret names this connector needs. Each is bound to the connector's host only. */
  secrets: z.array(secretName),
  auth,
  /** A helper that is installed with AssistAnt: its address and key are the installation's, so the owner types neither. Only shipped connectors may name one. */
  helper: z.strictObject({ address: z.string().min(1).max(80), key: secretName, explain: z.string().min(1).max(300), command: z.string().min(1).max(120) }).optional(),
  asked: z.array(asked).max(3).optional(),
  reads: z.array(readOperation).min(1),
  writes: z.array(writeOperation).default([]),
});

export type Manifest = z.infer<typeof manifestSchema>;
export type ReadOperation = Manifest["reads"][number];
export type WriteOperation = Manifest["writes"][number];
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
    errors.push(...pathRules(`reads.${op.id}`, op.path, op.params, ownerNames(m)));
    const example = op.example && validateParams(op.params, op.example);
    if (example && !example.ok) errors.push(`reads.${op.id}.example: ${example.error}`);
  }
  errors.push(...writeRules(m), ...ownerValueRules(m));
  return errors;
}

/** What `{name}` may stand for besides a parameter: a value asked at set-up, or the key when it goes in the path. */
const ownerNames = (m: Manifest): string[] => [...(m.asked ?? []).map((a) => a.name), ...(m.auth.type === "path" ? [m.auth.secret] : [])];

function ownerValueRules(m: Manifest): string[] {
  const errors: string[] = [];
  const names = ownerNames(m);
  if (new Set(names).size !== names.length) errors.push("asked: every name must be different, and not the key's");
  const operations = [...m.reads, ...m.writes];
  for (const op of operations) {
    for (const key of Object.keys(op.params)) if (names.includes(key)) errors.push(`${op.id}: "${key}" is filled by the owner, so it cannot be a parameter`);
  }
  // An asked value nothing uses is a forgotten one, such as a destination that never reaches the message.
  const used = [...operations.map((op) => op.path), ...m.writes.flatMap((w) => Object.values({ ...w.fixed.query, ...w.fixed.body }).map(String))].flatMap(placeholdersOf);
  for (const a of m.asked ?? []) if (!used.includes(a.name)) errors.push(`asked: "${a.name}" is used nowhere; put {${a.name}} in a path or a fixed value`);
  if (m.auth.type === "path") {
    const holder = `{${m.auth.secret}}`;
    if (!operations.some((op) => op.path.includes(holder))) errors.push(`auth: no path holds ${holder}`);
  }
  for (const w of m.writes) {
    for (const value of Object.values({ ...w.fixed.query, ...w.fixed.body })) {
      if (placeholdersOf(String(value)).length && !/^\{[^{}]+\}$/.test(String(value))) errors.push(`writes.${w.id}: a fixed value is filled only when it is exactly {name}`);
      for (const ph of placeholdersOf(String(value))) if (!(m.asked ?? []).some((a) => a.name === ph)) errors.push(`writes.${w.id}: fixed value {${ph}} is not asked at set-up`);
    }
    if (w.sends === undefined) continue;
    if (w.method !== "POST" || w.destructive === true || w.checks.length > 0) errors.push(`writes.${w.id}: an action that sends a message is a plain POST`);
    // Without this the draft, not the owner, would choose who gets the messages.
    const chosen = [w.path, ...Object.values({ ...w.fixed.query, ...w.fixed.body }).map(String)].flatMap(placeholdersOf);
    if (!chosen.some((name) => names.includes(name))) errors.push(`writes.${w.id}: the destination must be the owner's: an asked value or the key in the path`);
    const params = Object.entries(w.params);
    // The one thing the model may set is the text, so it cannot choose who receives it.
    if (params.length !== 1 || params[0]![0] !== w.sends || params[0]![1].type !== "string" || params[0]![1].in === "path") {
      errors.push(`writes.${w.id}: sends must name its only parameter, a text in the body or query. The recipient is a fixed or asked value`);
    }
  }
  return errors;
}

/** The rules for a path of a read or a write: no dot segments, and `{name}` matches the path parameters exactly. */
function pathRules(where: string, path: string, params: Record<string, { in: string }>, filled: string[]): string[] {
  const errors: string[] = [];
  if (path.split("/").some((segment) => segment === ".." || segment === ".")) {
    errors.push(`${where}: path must not contain "." or ".." segments`);
  }
  const pathParams = Object.entries(params).filter(([, p]) => p.in === "path").map(([k]) => k);
  const holders = placeholdersOf(path);
  for (const ph of holders) if (!pathParams.includes(ph) && !filled.includes(ph)) errors.push(`${where}: {${ph}} has no path parameter`);
  for (const key of pathParams) if (!holders.includes(key)) errors.push(`${where}: path parameter "${key}" is not in the path`);
  return errors;
}

function placeholdersOf(text: string): string[] {
  return [...text.matchAll(/\{([^}]*)\}/g)].map((x) => x[1] ?? "");
}

function writeRules(m: Manifest): string[] {
  const errors: string[] = [];
  const readIds = new Set(m.reads.map((r) => r.id));
  const writeIds = new Set<string>();
  for (const op of m.reads) {
    for (const [key, spec] of Object.entries(op.params)) {
      if (spec.in === "body") errors.push(`reads.${op.id}: parameter "${key}" cannot be in the body of a read`);
    }
  }
  for (const w of m.writes) {
    const where = `writes.${w.id}`;
    if (writeIds.has(w.id) || readIds.has(w.id)) errors.push(`${where}: duplicate operation id`);
    writeIds.add(w.id);
    errors.push(...pathRules(where, w.path, w.params, ownerNames(m)));

    const paramNames = new Set(Object.keys(w.params).map((k) => k.toLowerCase()));
    for (const [kind, values] of Object.entries(w.fixed)) {
      for (const key of Object.keys(values ?? {})) {
        if (paramNames.has(key.toLowerCase())) errors.push(`${where}: fixed ${kind} value "${key}" is also a parameter the model could set`);
      }
    }
    if (w.method === "DELETE") {
      if (Object.values(w.params).some((p) => p.in === "body") || w.fixed.body) errors.push(`${where}: a DELETE sends no body`);
      if (!w.destructive && !w.reversible) errors.push(`${where}: a DELETE must be destructive, or marked reversible`);
    }
    for (const c of w.checks) {
      if (c.kind === "fill" && c.intoBody && Object.keys(w.fixed.body ?? {}).some((k) => k.toLowerCase() === c.name.toLowerCase())) {
        errors.push(`${where}: fill "${c.name}" has the same name as a fixed body value`);
      }
    }

    const labelled = new Set<string>();
    const filled = new Set<string>();
    for (const c of w.checks) {
      if (!readIds.has(c.read)) errors.push(`${where}: check reads "${c.read}", which this connector does not have`);
      if (c.kind === "oneOf") {
        if (!Object.hasOwn(w.params, c.param)) errors.push(`${where}: check on unknown parameter "${c.param}"`);
        labelled.add(c.param);
      } else {
        filled.add(c.name);
        if (Object.hasOwn(w.params, c.name)) errors.push(`${where}: fill "${c.name}" has the same name as a parameter`);
      }
      for (const ref of Object.values(c.readParams ?? {}).flatMap(placeholdersOf)) {
        if (!Object.hasOwn(w.params, ref)) errors.push(`${where}: check refers to unknown parameter {${ref}}`);
      }
    }
    for (const ph of placeholdersOf(w.confirmationText)) {
      const [base, suffix, ...extra] = ph.split(".");
      const known =
        extra.length === 0 &&
        base !== undefined &&
        (suffix === undefined ? Object.hasOwn(w.params, base) || filled.has(base) : suffix === "label" && labelled.has(base));
      if (!known) errors.push(`${where}: confirmationText names {${ph}}, which does not exist`);
    }
    // Everything the model can set must be visible in the confirmationText, directly or through a looked-up name.
    const shownText = w.confirmationText;
    for (const key of Object.keys(w.params)) {
      const direct = new RegExp(`\\{${key}(\\.label)?\\}`).test(shownText);
      const viaFill = w.checks.some((c) => c.kind === "fill" && shownText.includes(`{${c.name}}`) && Object.values(c.readParams ?? {}).some((t) => t.includes(`{${key}}`)));
      if (!direct && !viaFill) errors.push(`${where}: parameter "${key}" is not shown in the confirmationText`);
    }
    if (w.destructive && (w.risk !== 2 || !w.phraseKind)) errors.push(`${where}: a destructive write must be risk 2 and name a phrase kind`);
    if (w.risk === 2 && !w.phraseKind) errors.push(`${where}: a risk 2 write must name a phrase kind`);
  }
  return errors;
}

/** "Chat ID -100200": what was typed at set-up, for the owner to check. Empty when nothing was asked. */
export const destinationWords = (manifest: Manifest, values: Record<string, string> = {}): string => (manifest.asked ?? []).map((a) => `${a.label} ${values[a.name] ?? ""}`).join(", ");

/** What a send action calls, as the owner checks it: host, path and fixed values. The key stays a placeholder. */
export function requestWords(manifest: Manifest, baseUrl: string, values: Record<string, string> = {}): string {
  const own = (text: string): string => text.replace(/\{([^}]+)\}/g, (whole, name: string) => values[name] ?? whole);
  const base = new URL(baseUrl);
  return manifest.writes
    .filter((w) => w.sends !== undefined)
    .map((w) => [`${w.method} ${base.host}${base.pathname.replace(/\/+$/, "")}${own(w.path)}`, ...Object.entries({ ...w.fixed.query, ...w.fixed.body }).map(([k, v]) => `${k}=${JSON.stringify(own(String(v)))}`)].join(", "))
    .join("; ");
}
