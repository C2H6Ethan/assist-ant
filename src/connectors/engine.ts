import { capResult } from "../tools/cap.ts";
import { secretForms } from "../secrets/scrub.ts";
import type { PhraseKind } from "../confirm/phrases.ts";
import { paramList, validateParams } from "./params.ts";
import { filled, sendRequest, type ConnectorEngineDeps } from "./request.ts";
import { atPath, keepFields, limitUntrusted, sanitize } from "./shape.ts";

export type { HttpClient, HttpRequest, HttpResponse, Install, ConnectorEngineDeps, Resolver, SecretReader } from "./request.ts";

export interface ReadCall {
  connector: string;
  op: string;
  params: Record<string, unknown>;
  /** For code that looks up one value, such as a watch: the answer is not cut to the size a model is given. */
  whole?: boolean;
}
export type ReadResult =
  | { ok: true; data: unknown; tainted: boolean; evidence: string }
  | { ok: false; error: string };

export interface PreparedWrite {
  /** "connector.operation", the kind of the pending action. */
  kind: string;
  connector: string;
  op: string;
  params: Record<string, unknown>;
  /** Values taken from the service for the request body and the confirmationText. */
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

export interface ConnectorEngine {
  read(call: ReadCall): Promise<ReadResult>;
  /** One line per read operation, for the system prompt. */
  index(): string[];
  /** One line per write operation, for the system prompt. */
  writeIndex(): string[];
  /** Check a write against live data and build its confirmationText. Reads only; changes nothing. */
  prepareWrite(call: ReadCall): Promise<PrepareResult>;
}

export interface WriteCall {
  connector: string;
  op: string;
  params: Record<string, unknown>;
  fills?: Record<string, string>;
}
export type WriteResult = { ok: true } | { ok: false; error: string };

/** Sends confirmed writes. Only the executor holds this (ADR 0003). */
export interface ConnectorWriter {
  execute(call: WriteCall): Promise<WriteResult>;
}

const READBACK_VALUE_LIMIT = 80;
const RESULT_LIMIT_BYTES = 8192;

const findInstall = (deps: ConnectorEngineDeps, connector: string) => deps.installs().find((i) => i.manifest.id === connector);

/** A value at a dot path, looking inside the first element when given a list. */
function valueAt(value: unknown, path: string): unknown {
  let current: unknown = Array.isArray(value) ? value[0] : value;
  for (const part of path.split(".")) {
    if (typeof current !== "object" || current === null) return undefined;
    current = (current as Record<string, unknown>)[part];
  }
  return current;
}

/** An entry passes when its named top-level field is text that starts with one of the allowed prefixes. */
function matchesFilter(item: unknown, filter: { field: string; prefixes: string[] }): boolean {
  if (typeof item !== "object" || item === null || !Object.hasOwn(item, filter.field)) return false;
  const value = (item as Record<string, unknown>)[filter.field];
  return typeof value === "string" && filter.prefixes.some((prefix) => value.startsWith(prefix));
}

export function createConnectorEngine(deps: ConnectorEngineDeps): ConnectorEngine {
  let evidenceCounter = 0;

  const read = async (call: ReadCall): Promise<ReadResult> => {
    const install = findInstall(deps, call.connector);
    const op = install?.manifest.reads.find((r) => r.id === call.op);
    if (!install || !op) return { ok: false, error: `unknown operation ${call.connector}.${call.op}` };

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

    const entries = op.filter && Array.isArray(parsed) ? parsed.filter((item) => matchesFilter(item, op.filter!)) : parsed;
    const kept = keepFields(entries, [...op.keep, ...op.untrusted]);
    const clean = sanitize(kept, secretForms(deps.secrets.allValues()));
    let tainted = false;
    for (const path of op.untrusted) {
      if (atPath(clean, path.split("."), (holder, key) => (holder[key] = limitUntrusted(holder[key])))) tainted = true;
    }

    const text = JSON.stringify(clean);
    const data = !call.whole && Buffer.byteLength(text) > RESULT_LIMIT_BYTES ? capResult(text, RESULT_LIMIT_BYTES) : clean;
    evidenceCounter += 1;
    return { ok: true, data, tainted, evidence: `r${evidenceCounter}` };
  };

  return {
    read,
    index: () =>
      deps.installs().flatMap(({ manifest }) =>
        manifest.reads.map((op) => `${manifest.id}.${op.id}(${paramList(op.params)}) - ${op.description}`),
      ),
    writeIndex: () =>
      deps.installs().flatMap(({ manifest }) =>
        manifest.writes.filter((op) => op.sends === undefined).map((op) => `${manifest.id}.${op.id}(${paramList(op.params)}) - ${op.description}`),
      ),

    async prepareWrite(call) {
      const install = findInstall(deps, call.connector);
      const op = install?.manifest.writes.find((w) => w.id === call.op);
      if (!install || !op) return { ok: false, error: `unknown write operation ${call.connector}.${call.op}` };
      // Its readback would cut a long text, and it would skip the checks and the limit on messages.
      if (op.sends !== undefined) return { ok: false, error: "this one sends the owner a message; use send_message" };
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
        const result = await read({ connector: call.connector, op: check.read, params: lookupParams });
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
      const sentence = op.confirmationText.replace(/\{([^}]+)\}/g, (_, ph: string) => {
        const [base = "", suffix] = ph.split(".");
        if (suffix === "label") return plain(labels[base] ?? "");
        return plain(fills[base] ?? String(checked.values[base] ?? ""));
      });
      // Built by code from the request itself, so a drafted sentence cannot hide where it goes or what it adds.
      const request = () => {
        const path = op.path.replace(/\{([^}]+)\}/g, (_, key: string) => plain(String(checked.values[key] ?? "")));
        const fixed = Object.entries({ ...op.fixed.query, ...op.fixed.body }).map(([key, value]) => `${key}=${plain(JSON.stringify(value))}`);
        return `${op.method} ${new URL(install.baseUrl).host}${path}${fixed.length ? `, always with ${fixed.join(", ")}` : ""}`;
      };
      const summary = install.showRequest ? `${sentence} (this sends ${request()})` : sentence;
      return {
        ok: true,
        prepared: {
          kind: `${call.connector}.${op.id}`,
          connector: call.connector,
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

export function createConnectorWriter(deps: ConnectorEngineDeps): ConnectorWriter {
  return {
    async execute(call) {
      const install = findInstall(deps, call.connector);
      const op = install?.manifest.writes.find((w) => w.id === call.op);
      if (!install || !op) return { ok: false, error: `unknown write operation ${call.connector}.${call.op}` };
      const checked = validateParams(op.params, call.params);
      if (!checked.ok) return { ok: false, error: checked.error };

      const body: Record<string, unknown> = {};
      for (const [key, spec] of Object.entries(op.params)) {
        if (spec.in === "body" && checked.values[key] !== undefined) body[key] = checked.values[key];
      }
      for (const check of op.checks) {
        if (check.kind === "fill" && check.intoBody && call.fills?.[check.name] !== undefined) body[check.name] = call.fills[check.name];
      }
      Object.assign(body, filled(op.fixed.body ?? {}, install.values)); // fixed values always win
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

