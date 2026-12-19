import { createPackEngine, createPackWriter, type HttpRequest, type HttpResponse, type Install, type PackEngineDeps } from "../../src/packs/engine.ts";
import { parseManifest } from "../../src/packs/manifest.ts";
import { notesManifest } from "./fixtures/notes-pack.ts";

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
  const deps: PackEngineDeps = {
    installs: [{ manifest: parsed.manifest, baseUrl: "http://notes.lan:8080", network: "lan", allowedAddresses: ["192.168.1.20"], ...opts.install }],
    secrets: {
      get: (pack, name) => (opts.secrets ?? { "notes.apiKey": API_KEY })[`${pack}.${name}`],
      allValues: () => Object.values(opts.secrets ?? { "notes.apiKey": API_KEY }),
    },
    resolve: async (host) => (opts.resolve ?? (() => ["192.168.1.20"]))(host),
    http: async (req) => {
      requests.push(req);
      return (opts.respond ?? (() => json({ id: 7, title: "Groceries" })))(req);
    },
  };
  const engine = createPackEngine(deps);
  const writer = createPackWriter(deps);
  return { engine, writer, requests };
}

export const json = (body: unknown, status = 200, headers: Record<string, string> = {}): HttpResponse => ({
  status,
  headers: { "content-type": "application/json", ...headers },
  body: JSON.stringify(body),
});
