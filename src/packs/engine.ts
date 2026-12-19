import { capResult } from "../tools/cap.ts";
import { canonicalAddress, classifyAddress } from "./egress.ts";
import type { Manifest, ParamSpec, ReadOperation } from "./manifest.ts";

/** One installed pack: the manifest plus what the owner told us at install time. */
export interface Install {
  manifest: Manifest;
  /** The one host this pack may call, named by the owner. */
  baseUrl: string;
  /** "lan" packs may reach private addresses; "internet" packs may not. */
  network: "lan" | "internet";
  /**
   * For a "lan" pack: the addresses the owner confirmed at install time. The pack may reach
   * only these, so a changed DNS answer cannot send its secret to the router or another device.
   */
  allowedAddresses?: string[];
}

export interface SecretReader {
  get(pack: string, name: string): string | undefined;
  /** Every stored secret value, so results can be scrubbed of any of them. */
  allValues(): string[];
}

export interface HttpRequest {
  method: "GET";
  url: URL;
  /** The already-checked address to connect to. The client must not resolve the host again. */
  address: string;
  headers: Record<string, string>;
}
export interface HttpResponse {
  status: number;
  headers: Record<string, string>;
  body: string;
}
/**
 * Sends the request to `address` (never a second DNS lookup), follows no redirect and
 * reads at most a bounded amount of the body.
 */
export type HttpClient = (req: HttpRequest) => Promise<HttpResponse>;
export type Resolver = (hostname: string) => Promise<string[]>;

export interface ReadCall {
  pack: string;
  op: string;
  params: Record<string, unknown>;
}
export type ReadResult =
  | { ok: true; data: unknown; tainted: boolean; evidence: string }
  | { ok: false; error: string };

export interface PackEngine {
  read(call: ReadCall): Promise<ReadResult>;
  /** One line per read operation, for the system prompt. */
  index(): string[];
}

export interface PackEngineDeps {
  installs: Install[];
  secrets: SecretReader;
  http: HttpClient;
  resolve: Resolver;
}

const UNTRUSTED_FIELD_LIMIT = 500;
const RESULT_LIMIT_BYTES = 8192;
const SECRET_LOOKING_NAME = /key|pass(word|wd|phrase)?$|^pass|pwd|secret|token|credential|authoriz|cookie|session[_-]?(id|key|token)|private|signature/i;

export function createPackEngine(deps: PackEngineDeps): PackEngine {
  let evidenceCounter = 0;
  return {
    index: () =>
      deps.installs.flatMap(({ manifest }) =>
        manifest.reads.map((op) => {
          const params = Object.entries(op.params)
            .map(([name, spec]) => `${name}: ${describe(spec)}${spec.required ? ", required" : ""}`)
            .join("; ");
          return `${manifest.id}.${op.id}(${params}) - ${op.description}`;
        }),
      ),
    async read(call) {
      const install = deps.installs.find((i) => i.manifest.id === call.pack);
      const op = install?.manifest.reads.find((r) => r.id === call.op);
      if (!install || !op) return { ok: false, error: `unknown operation ${call.pack}.${call.op}` };

      const checked = validateParams(op, call.params);
      if (!checked.ok) return { ok: false, error: checked.error };
      const url = buildUrl(install.baseUrl, op, checked.values);
      if (!url) return { ok: false, error: "the request would leave the pack's own host" };
      const addresses = await deps.resolve(url.hostname.replace(/^\[|\]$/g, ""));
      const [address] = addresses;
      if (!address) return { ok: false, error: `cannot resolve ${url.hostname}` };
      const pinned = new Set((install.allowedAddresses ?? []).map(canonicalAddress));
      for (const a of addresses) {
        const kind = classifyAddress(a);
        const refused =
          kind === "forbidden" ||
          (kind === "private" && install.network !== "lan") ||
          (install.network === "lan" && !pinned.has(canonicalAddress(a)));
        if (refused) return { ok: false, error: `${url.hostname} resolves to an address this pack may not reach` };
      }

      const headers: Record<string, string> = {};
      const auth = install.manifest.auth;
      if (auth.type !== "none") {
        const secret = deps.secrets.get(install.manifest.id, auth.secret);
        if (secret === undefined) return { ok: false, error: `secret ${auth.secret} is not set` };
        if (auth.type === "header") headers[auth.name] = secret;
        else headers["Authorization"] = `Bearer ${secret}`;
      }

      const response = await deps.http({ method: "GET", url, address, headers });
      // A redirect could lead to another host, so none is followed.
      if (response.status >= 300 && response.status < 400) {
        return { ok: false, error: `the service answered with a redirect (${response.status}); not followed` };
      }
      // Only the status is reported: an error body can hold anything.
      if (response.status < 200 || response.status >= 300) {
        return { ok: false, error: `the service answered with status ${response.status}` };
      }
      let parsed: unknown;
      try {
        parsed = JSON.parse(response.body);
      } catch {
        return { ok: false, error: "the service did not answer with JSON" };
      }

      const kept = keepFields(parsed, [...op.keep, ...op.untrusted]);
      const clean = sanitize(kept, secretForms(deps.secrets.allValues()));
      let tainted = false;
      for (const path of op.untrusted) {
        if (atPath(clean, path.split("."), (holder, key) => (holder[key] = limitUntrusted(holder[key])))) tainted = true;
      }

      const text = JSON.stringify(clean);
      const data = Buffer.byteLength(text) > RESULT_LIMIT_BYTES ? capResult(text, RESULT_LIMIT_BYTES) : clean;
      evidenceCounter += 1;
      return { ok: true, data, tainted, evidence: `r${evidenceCounter}` };
    },
  };
}

type Checked = { ok: true; values: Record<string, string | number | boolean> } | { ok: false; error: string };

/** Check every parameter against the manifest. Nothing is sent unless all pass. */
function validateParams(op: ReadOperation, given: Record<string, unknown>): Checked {
  const values: Record<string, string | number | boolean> = {};
  for (const key of Object.keys(given)) {
    if (!Object.hasOwn(op.params, key)) return { ok: false, error: `unknown parameter "${key}"; allowed: ${Object.keys(op.params).join(", ")}` };
  }
  for (const [key, spec] of Object.entries(op.params)) {
    const value = given[key];
    if (value === undefined) {
      if (spec.required) return { ok: false, error: `missing required parameter "${key}" (${describe(spec)})` };
      continue;
    }
    const problem = checkValue(spec, value);
    if (problem) return { ok: false, error: `parameter "${key}": ${problem}` };
    values[key] = value as string | number | boolean;
  }
  return { ok: true, values };
}

function describe(spec: ParamSpec): string {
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

/** The full URL, keeping any path prefix of the base URL, or undefined if it would not stay on the base URL's origin. */
function buildUrl(baseUrl: string, op: ReadOperation, values: Record<string, string | number | boolean>): URL | undefined {
  const base = new URL(baseUrl);
  const path = op.path.replace(/\{([^}]+)\}/g, (_, key: string) => encodeURIComponent(String(values[key])));
  const url = new URL(`${base.pathname.replace(/\/+$/, "")}${path}`, base.origin);
  if (url.origin !== base.origin || !url.pathname.startsWith(base.pathname.replace(/\/+$/, "") + "/")) return undefined;
  for (const [key, spec] of Object.entries(op.params)) {
    const value = values[key];
    if (spec.in === "query" && value !== undefined) url.searchParams.set(key, String(value));
  }
  return url;
}

/** Keep only the listed dot paths (`a.b`, `list[].name`). Everything else is dropped. */
function keepFields(value: unknown, paths: string[]): unknown {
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

/** The forms a secret may take when a service echoes it: as is, base64, URL-encoded, hex. Longest first. */
function secretForms(secrets: string[]): string[] {
  const forms = new Set<string>();
  for (const secret of secrets) {
    if (secret.length === 0) continue;
    forms.add(secret);
    forms.add(Buffer.from(secret).toString("base64"));
    forms.add(Buffer.from(secret).toString("base64url"));
    forms.add(encodeURIComponent(secret));
    forms.add(Buffer.from(secret).toString("hex"));
  }
  return [...forms].sort((x, y) => y.length - x.length);
}

/** Drop fields named like secrets and blank out secret values wherever they appear, in text or in keys. */
function sanitize(value: unknown, forms: string[]): unknown {
  const scrub = (text: string) => forms.reduce((t, form) => t.split(form).join("[redacted]"), text);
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
function atPath(value: unknown, parts: string[], visit: (holder: Record<string, unknown>, key: string) => void): boolean {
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
function limitUntrusted(value: unknown): unknown {
  if (typeof value === "string") return value.length > UNTRUSTED_FIELD_LIMIT ? `${value.slice(0, UNTRUSTED_FIELD_LIMIT)}…` : value;
  if (Array.isArray(value)) return value.map(limitUntrusted);
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, limitUntrusted(v)]));
  }
  return value;
}
