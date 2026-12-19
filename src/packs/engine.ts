import { capResult } from "../tools/cap.ts";
import { scrubText, secretForms } from "../secrets/scrub.ts";
import { canonicalAddress, classifyAddress } from "./egress.ts";
import type { PhraseKind } from "../confirm/phrases.ts";
import type { Manifest, ParamSpec } from "./manifest.ts";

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
  method: "GET" | "POST" | "PUT" | "DELETE";
  url: URL;
  /** The already-checked address to connect to. The client must not resolve the host again. */
  address: string;
  headers: Record<string, string>;
  /** JSON text, for POST and PUT. */
  body?: string;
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

export interface PreparedWrite {
  /** "pack.operation", the kind of the pending action. */
  kind: string;
  pack: string;
  op: string;
  params: Record<string, unknown>;
  /** Values taken from the service for the request body and the readback. */
  fills: Record<string, string>;
  /** What will happen, built from the manifest template and live data. Completes "I will ...". */
  summary: string;
  baseTier: 1 | 2;
  destructive: boolean;
  phraseKind?: PhraseKind;
  /** A lookup returned outside text. */
  tainted: boolean;
}
export type PrepareResult = { ok: true; prepared: PreparedWrite } | { ok: false; error: string; tainted?: boolean };

export interface PackEngine {
  read(call: ReadCall): Promise<ReadResult>;
  /** One line per read operation, for the system prompt. */
  index(): string[];
  /** One line per write operation, for the system prompt. */
  writeIndex(): string[];
  /** Check a write against live data and build its readback. Reads only; changes nothing. */
  prepareWrite(call: ReadCall): Promise<PrepareResult>;
}

export interface WriteCall {
  pack: string;
  op: string;
  params: Record<string, unknown>;
  fills?: Record<string, string>;
}
export type WriteResult = { ok: true } | { ok: false; error: string };

/** Sends confirmed writes. Only the executor holds this (ADR 0003). */
export interface PackWriter {
  execute(call: WriteCall): Promise<WriteResult>;
}

export interface PackEngineDeps {
  installs: Install[];
  secrets: SecretReader;
  http: HttpClient;
  resolve: Resolver;
}

const READBACK_VALUE_LIMIT = 80;
const UNTRUSTED_FIELD_LIMIT = 500;
const RESULT_LIMIT_BYTES = 8192;
const SECRET_LOOKING_NAME = /key|pass(word|wd|phrase)?$|^pass|pwd|secret|token|credential|authoriz|cookie|session[_-]?(id|key|token)|private|signature/i;

type Values = Record<string, string | number | boolean>;

interface RequestSpec {
  method: HttpRequest["method"];
  path: string;
  specs: Record<string, ParamSpec>;
  values: Values;
  fixedQuery?: Record<string, string | number | boolean>;
  body?: Record<string, unknown>;
}

/** The one place a request is built, checked and sent: address rules, secret injection, no redirects. */
async function sendRequest(deps: PackEngineDeps, install: Install, req: RequestSpec): Promise<{ ok: true; response: HttpResponse } | { ok: false; error: string }> {
  const url = buildUrl(install.baseUrl, req.path, req.specs, req.values, req.fixedQuery ?? {});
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
  if (req.body) headers["content-type"] = "application/json";

  const response = await deps.http({ method: req.method, url, address, headers, ...(req.body ? { body: JSON.stringify(req.body) } : {}) });
  // A redirect could lead to another host, so none is followed.
  if (response.status >= 300 && response.status < 400) {
    return { ok: false, error: `the service answered with a redirect (${response.status}); not followed` };
  }
  // Only the status is reported: an error body can hold anything.
  if (response.status < 200 || response.status >= 300) {
    return { ok: false, error: `the service answered with status ${response.status}` };
  }
  return { ok: true, response };
}

const find = (deps: PackEngineDeps, pack: string) => deps.installs.find((i) => i.manifest.id === pack);

/** A value at a dot path, looking inside the first element when given a list. */
function valueAt(value: unknown, path: string): unknown {
  let current: unknown = Array.isArray(value) ? value[0] : value;
  for (const part of path.split(".")) {
    if (typeof current !== "object" || current === null) return undefined;
    current = (current as Record<string, unknown>)[part];
  }
  return current;
}

export function createPackEngine(deps: PackEngineDeps): PackEngine {
  let evidenceCounter = 0;

  const read = async (call: ReadCall): Promise<ReadResult> => {
    const install = find(deps, call.pack);
    const op = install?.manifest.reads.find((r) => r.id === call.op);
    if (!install || !op) return { ok: false, error: `unknown operation ${call.pack}.${call.op}` };

    const checked = validateParams(op.params, call.params);
    if (!checked.ok) return { ok: false, error: checked.error };
    const sent = await sendRequest(deps, install, { method: "GET", path: op.path, specs: op.params, values: checked.values });
    if (!sent.ok) return sent;
    let parsed: unknown;
    try {
      parsed = JSON.parse(sent.response.body);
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
  };

  return {
    read,
    index: () =>
      deps.installs.flatMap(({ manifest }) =>
        manifest.reads.map((op) => `${manifest.id}.${op.id}(${paramList(op.params)}) - ${op.description}`),
      ),
    writeIndex: () =>
      deps.installs.flatMap(({ manifest }) =>
        manifest.writes.map((op) => `${manifest.id}.${op.id}(${paramList(op.params)}) - ${op.description}`),
      ),

    async prepareWrite(call) {
      const install = find(deps, call.pack);
      const op = install?.manifest.writes.find((w) => w.id === call.op);
      if (!install || !op) return { ok: false, error: `unknown write operation ${call.pack}.${call.op}` };
      const checked = validateParams(op.params, call.params);
      if (!checked.ok) return { ok: false, error: checked.error };

      const labels: Record<string, string> = {};
      const fills: Record<string, string> = {};
      let tainted = false;
      for (const check of op.checks) {
        const lookupParams: Record<string, unknown> = {};
        for (const [key, template] of Object.entries(check.readParams ?? {})) {
          const only = /^\{([^}]+)\}$/.exec(template);
          lookupParams[key] = only?.[1] !== undefined ? checked.values[only[1]] : template.replace(/\{([^}]+)\}/g, (_, k: string) => String(checked.values[k]));
        }
        const result = await read({ pack: call.pack, op: check.read, params: lookupParams });
        if (!result.ok) return { ok: false, error: `could not check ${op.id}: ${result.error}`, tainted };
        if (result.tainted) tainted = true;
        const items = Array.isArray(result.data) ? result.data : [result.data];
        if (check.kind === "oneOf") {
          const choices = items.map((item) => ({ value: valueAt([item], check.valuePath), label: valueAt([item], check.labelPath) }));
          const hit = choices.find((c) => String(c.value) === String(checked.values[check.param]));
          if (!hit) {
            const valid = choices.map((c) => `${String(c.value)} (${String(c.label)})`).join(", ");
            return { ok: false, error: `${check.param} must be one of: ${valid}`, tainted };
          }
          labels[check.param] = String(hit.label);
        } else {
          const found = valueAt(result.data, check.path);
          if (typeof found !== "string" && typeof found !== "number") return { ok: false, error: `could not find ${check.name} for this request` };
          fills[check.name] = String(found);
        }
      }

      // Values from the service or the model may not shape the sentence: one line, short, no control characters.
      const plain = (value: string) => {
        const line = value.replace(/[\p{C}\s]+/gu, " ").trim();
        return line.length > READBACK_VALUE_LIMIT ? `${line.slice(0, READBACK_VALUE_LIMIT)}...` : line;
      };
      const summary = op.readback.replace(/\{([^}]+)\}/g, (_, ph: string) => {
        const [base = "", suffix] = ph.split(".");
        if (suffix === "label") return plain(labels[base] ?? "");
        return plain(fills[base] ?? String(checked.values[base] ?? ""));
      });
      return {
        ok: true,
        prepared: {
          kind: `${call.pack}.${op.id}`,
          pack: call.pack,
          op: op.id,
          params: call.params,
          fills,
          summary,
          baseTier: op.risk,
          destructive: op.destructive === true,
          ...(op.phraseKind ? { phraseKind: op.phraseKind } : {}),
          tainted,
        },
      };
    },
  };
}

export function createPackWriter(deps: PackEngineDeps): PackWriter {
  return {
    async execute(call) {
      const install = find(deps, call.pack);
      const op = install?.manifest.writes.find((w) => w.id === call.op);
      if (!install || !op) return { ok: false, error: `unknown write operation ${call.pack}.${call.op}` };
      const checked = validateParams(op.params, call.params);
      if (!checked.ok) return { ok: false, error: checked.error };

      const body: Record<string, unknown> = {};
      for (const [key, spec] of Object.entries(op.params)) {
        if (spec.in === "body" && checked.values[key] !== undefined) body[key] = checked.values[key];
      }
      for (const check of op.checks) {
        if (check.kind === "fill" && check.intoBody && call.fills?.[check.name] !== undefined) body[check.name] = call.fills[check.name];
      }
      Object.assign(body, op.fixed.body ?? {}); // fixed values always win
      const hasBody = op.method !== "DELETE";
      const sent = await sendRequest(deps, install, {
        method: op.method,
        path: op.path,
        specs: op.params,
        values: checked.values,
        fixedQuery: op.fixed.query ?? {},
        ...(hasBody ? { body } : {}),
      });
      return sent.ok ? { ok: true } : { ok: false, error: sent.error };
    },
  };
}

function paramList(params: Record<string, ParamSpec>): string {
  return Object.entries(params)
    .map(([name, spec]) => `${name}: ${describe(spec)}${spec.required ? ", required" : ""}`)
    .join("; ");
}

type Checked = { ok: true; values: Record<string, string | number | boolean> } | { ok: false; error: string };

/** Check every parameter against the manifest. Nothing is sent unless all pass. */
function validateParams(specs: Record<string, ParamSpec>, given: Record<string, unknown>): Checked {
  const values: Record<string, string | number | boolean> = {};
  for (const key of Object.keys(given)) {
    if (!Object.hasOwn(specs, key)) return { ok: false, error: `unknown parameter "${key}"; allowed: ${Object.keys(specs).join(", ")}` };
  }
  for (const [key, spec] of Object.entries(specs)) {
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
function buildUrl(baseUrl: string, pathTemplate: string, specs: Record<string, ParamSpec>, values: Values, fixedQuery: Values): URL | undefined {
  const base = new URL(baseUrl);
  const path = pathTemplate.replace(/\{([^}]+)\}/g, (_, key: string) => encodeURIComponent(String(values[key])));
  const prefix = base.pathname.replace(/\/+$/, "");
  const url = new URL(`${prefix}${path}`, base.origin);
  if (url.origin !== base.origin || !url.pathname.startsWith(`${prefix}/`)) return undefined;
  for (const [key, spec] of Object.entries(specs)) {
    const value = values[key];
    if (spec.in === "query" && value !== undefined) url.searchParams.set(key, String(value));
  }
  for (const [key, value] of Object.entries(fixedQuery)) url.searchParams.set(key, String(value));
  return url;
}

/** Keep only the listed dot paths (`a.b`, `list[].name`). Everything else is dropped. */
function keepFields(value: unknown, paths: string[]): unknown {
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
function sanitize(value: unknown, forms: string[]): unknown {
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
