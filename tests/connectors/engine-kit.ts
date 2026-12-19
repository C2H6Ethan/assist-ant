import { createConnectorEngine, createConnectorWriter, type HttpRequest, type HttpResponse, type Install, type ConnectorEngineDeps } from "../../src/connectors/engine.ts";
import { parseManifest } from "../../src/connectors/manifest.ts";
import { notesManifest } from "./fixtures/notes-connector.ts";

export const API_KEY = "sk-test-key-123456";

export interface SetupOptions {
  respond?: (req: HttpRequest) => HttpResponse;
  resolve?: (host: string) => string[];
  install?: Partial<Install>;
  secrets?: Record<string, string>;
}

export function setup(opts: SetupOptions = {}) {
  const requests: HttpRequest[] = [];
  const parsed = parseManifest(structuredClone(notesManifest));
  if (!parsed.ok) throw new Error(parsed.errors.join("; "));
  const deps: ConnectorEngineDeps = {
    installs: () => [{ manifest: parsed.manifest, baseUrl: "http://notes.lan:8080", network: "lan", allowedAddresses: ["192.168.1.20"], ...opts.install }],
    secrets: {
      get: (connector, name) => (opts.secrets ?? { "notes.apiKey": API_KEY })[`${connector}.${name}`],
      allValues: () => Object.values(opts.secrets ?? { "notes.apiKey": API_KEY }),
    },
    resolve: async (host) => (opts.resolve ?? (() => ["192.168.1.20"]))(host),
    http: async (req) => {
      requests.push(req);
      return (opts.respond ?? (() => json({ id: 7, title: "Groceries" })))(req);
    },
  };
  const engine = createConnectorEngine(deps);
  const writer = createConnectorWriter(deps);
  return { engine, writer, requests };
}

export const json = (body: unknown, status = 200, headers: Record<string, string> = {}): HttpResponse => ({
  status,
  headers: { "content-type": "application/json", ...headers },
  body: JSON.stringify(body),
});
