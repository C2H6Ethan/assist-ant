import { canonicalAddress, classifyAddress } from "./egress.ts";
import type { Manifest, ParamSpec } from "./manifest.ts";

/** One installed connector: the manifest plus what the owner told us at install time. */
export interface Install {
  manifest: Manifest;
  /** Nobody reviewed the manifest, so its confirmations also show the request as code would send it. */
  showRequest?: boolean;
  /** What the owner typed for the manifest's `asked` values. */
  values?: Record<string, string>;
  /** The one host this connector may call, named by the owner. */
  baseUrl: string;
  /** "lan" connectors may reach private addresses; "internet" connectors may not. */
  network: "lan" | "internet";
  /**
   * For a "lan" connector: the addresses the owner confirmed at install time. The connector may reach
   * only these, so a changed DNS answer cannot send its secret to the router or another device.
   */
  allowedAddresses?: string[];
  /** How long to wait for this connector's answers. Long operations (a stack update) need more than the default. */
  timeoutMs?: number;
}

export interface SecretReader {
  get(connector: string, name: string): string | undefined;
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
  /** Overrides the client's default wait. */
  timeoutMs?: number;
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

/** What both the reading engine and the writer need. */
export interface ConnectorEngineDeps {
  /** The connectors that are on right now. Asked on every call, so turning one on or off needs no restart. */
  installs: () => Install[];
  secrets: SecretReader;
  http: HttpClient;
  resolve: Resolver;
}

export type Values = Record<string, string | number | boolean>;

export interface RequestSpec {
  method: HttpRequest["method"];
  path: string;
  specs: Record<string, ParamSpec>;
  values: Values;
  fixedQuery?: Record<string, string | number | boolean>;
  body?: Record<string, unknown>;
}

/** The one place a request is built, checked and sent: address rules, secret injection, no redirects. */
export async function sendRequest(deps: ConnectorEngineDeps, install: Install, req: RequestSpec): Promise<{ ok: true; response: HttpResponse } | { ok: false; error: string }> {
  const auth = install.manifest.auth;
  const secret = auth.type === "none" ? undefined : deps.secrets.get(install.manifest.id, auth.secret);
  if (auth.type !== "none" && secret === undefined) return { ok: false, error: `secret ${auth.secret} is not set` };
  const owned: Record<string, string> = { ...install.values, ...(auth.type === "path" ? { [auth.secret]: secret! } : {}) };
  const url = buildUrl(install.baseUrl, req.path, req.specs, req.values, filled(req.fixedQuery ?? {}, install.values), owned);
  if (!url) return { ok: false, error: "the request would leave the connector's own host" };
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
    if (refused) return { ok: false, error: `${url.hostname} resolves to an address this connector may not reach` };
  }

  const headers: Record<string, string> = {};
  if (auth.type === "header") headers[auth.name] = secret!;
  else if (auth.type === "bearer") headers["Authorization"] = `Bearer ${secret}`;
  if (req.body) headers["content-type"] = "application/json";

  const response = await deps.http({ method: req.method, url, address, headers, ...(req.body ? { body: JSON.stringify(filled(req.body, install.values)) } : {}), ...(install.timeoutMs ? { timeoutMs: install.timeoutMs } : {}) });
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

/** Fixed values that are exactly `{name}` take what the owner typed. */
const filled = <T>(fixed: Record<string, T>, values: Record<string, string> = {}): Record<string, T | string> =>
  Object.fromEntries(Object.entries(fixed).map(([key, value]) => {
    const name = typeof value === "string" ? /^\{([^}]+)\}$/.exec(value)?.[1] : undefined;
    return [key, name !== undefined && Object.hasOwn(values, name) ? values[name]! : value];
  }));

/** The full URL, keeping any path prefix of the base URL, or undefined if it would not stay on the base URL's origin. */
function buildUrl(baseUrl: string, pathTemplate: string, specs: Record<string, ParamSpec>, values: Values, fixedQuery: Values, owned: Record<string, string>): URL | undefined {
  const base = new URL(baseUrl);
  // A colon is common in keys and harmless inside a path segment.
  const path = pathTemplate.replace(/\{([^}]+)\}/g, (_, key: string) => encodeURIComponent(String(Object.hasOwn(owned, key) ? owned[key] : values[key])).replaceAll("%3A", ":"));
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

