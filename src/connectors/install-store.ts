import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { writeAtomic } from "../storage/atomic-file.ts";
import { readJson } from "../storage/json-file.ts";
import { parseManifest, type Manifest } from "./manifest.ts";
import type { Install } from "./request.ts";

/** What the owner told us when turning an app on. The manifest itself always comes from the shipped catalogue. */
export interface InstallRecord {
  id: string;
  baseUrl: string;
  network: "lan" | "internet";
  /** For a "lan" app: the addresses the owner confirmed. The app may reach only these. */
  allowedAddresses?: string[] | undefined;
  timeoutMs?: number | undefined;
  enabled: boolean;
}

export interface CatalogueEntry {
  id: string;
  /** The short name, such as "Sonarr". */
  name: string;
  summary: string;
  keyHelp: string;
  exampleAddress: string;
  manifest: Manifest;
}

export interface InstallRow extends InstallRecord {
  name: string;
  /** Pinned in the config file: it cannot be changed or removed from the Dashboard. */
  fixed: boolean;
}

export type Done = { ok: true } | { ok: false; error: string };

export interface InstallStore {
  /** The apps that are on right now: pinned ones first, then the ones turned on from the Dashboard. */
  installs(): Install[];
  records(): InstallRow[];
  catalogue(): CatalogueEntry[];
  add(record: InstallRecord): Done;
  update(id: string, change: Partial<Pick<InstallRecord, "baseUrl" | "network" | "allowedAddresses">>): Done;
  setEnabled(id: string, enabled: boolean): Done;
  remove(id: string): Done;
}

export interface InstallStoreDeps {
  /** `connectors.json` in the data folder. */
  file: string;
  /** The shipped folder of reviewed manifests. */
  catalogueDir: string;
  /** Apps pinned in the config file, already checked. */
  configured: Install[];
}

const ID = /^[a-z][a-z0-9_]{0,39}$/;
const PINNED = "That app is set in the config file, so it can only be changed there.";

/** Loads every valid manifest of the catalogue folder. A file that does not pass the manifest rules is left out. */
function loadCatalogue(dir: string): CatalogueEntry[] {
  return readdirSync(dir)
    .filter((name) => name.endsWith(".json"))
    .sort()
    .flatMap((name) => {
      try {
        const parsed = parseManifest(JSON.parse(readFileSync(join(dir, name), "utf8")));
        return parsed.ok && `${parsed.manifest.id}.json` === name ? [{ id: parsed.manifest.id, name: parsed.manifest.name ?? parsed.manifest.title, summary: parsed.manifest.summary ?? "", keyHelp: parsed.manifest.keyHelp ?? "Copy the key from the app's settings.", exampleAddress: parsed.manifest.exampleAddress ?? "http://192.168.1.20:8080", manifest: parsed.manifest }] : [];
      } catch {
        return [];
      }
    });
}

/** The reason an address or network choice is not allowed, or undefined when it is fine. */
function problemWith(record: Pick<InstallRecord, "baseUrl" | "network" | "allowedAddresses">): string | undefined {
  let url: URL;
  try {
    url = new URL(record.baseUrl);
  } catch {
    return "That is not a web address. It should start with http:// or https://.";
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return "The address must start with http:// or https://.";
  if (url.username || url.password) return "Leave the name or password out of the address.";
  if (record.network === "internet" && url.protocol !== "https:") return "An app on the internet must use https://.";
  if (record.network === "lan" && (record.allowedAddresses?.length ?? 0) === 0) return "A home-network app needs the addresses you confirmed.";
  return undefined;
}

export function createInstallStore(deps: InstallStoreDeps): InstallStore {
  const catalogue = loadCatalogue(deps.catalogueDir);
  const known = new Map(catalogue.map((entry) => [entry.id, entry]));
  const pinnedIds = new Set(deps.configured.map((i) => i.manifest.id));

  const isRecord = (value: unknown): value is InstallRecord => {
    if (typeof value !== "object" || value === null) return false;
    const r = value as Record<string, unknown>;
    return typeof r["id"] === "string" && known.has(r["id"]) && typeof r["baseUrl"] === "string" && (r["network"] === "lan" || r["network"] === "internet") && typeof r["enabled"] === "boolean" && problemWith(r as unknown as InstallRecord) === undefined;
  };
  const load = (): InstallRecord[] => {
    const parsed = readJson<{ installed?: unknown }>(deps.file, {});
    return Array.isArray(parsed.installed) ? parsed.installed.filter(isRecord).filter((r) => !pinnedIds.has(r.id)) : [];
  };
  let records = load();
  const save = (next: InstallRecord[]): void => {
    writeAtomic(deps.file, JSON.stringify({ installed: next }, null, 2));
    records = next;
  };
  const find = (id: string): InstallRecord | undefined => records.find((r) => r.id === id);

  const toInstall = (r: InstallRecord): Install => ({
    manifest: known.get(r.id)!.manifest,
    baseUrl: r.baseUrl,
    network: r.network,
    ...(r.allowedAddresses ? { allowedAddresses: r.allowedAddresses } : {}),
    ...(r.timeoutMs ? { timeoutMs: r.timeoutMs } : {}),
  });

  return {
    installs: () => [...deps.configured, ...records.filter((r) => r.enabled).map(toInstall)],
    records: () => [
      ...deps.configured.map((i) => ({ id: i.manifest.id, name: i.manifest.name ?? i.manifest.title, baseUrl: i.baseUrl, network: i.network, allowedAddresses: i.allowedAddresses, enabled: true, fixed: true })),
      ...records.map((r) => ({ ...r, name: known.get(r.id)!.name, fixed: false })),
    ],
    catalogue: () => catalogue,

    add(record) {
      if (!ID.test(record.id) || !known.has(record.id)) return { ok: false, error: "That app is not in the catalogue." };
      const existing = find(record.id);
      // An app that was turned off can be turned on again, with the address the owner checked this time.
      if (pinnedIds.has(record.id) || (existing && existing.enabled)) return { ok: false, error: "That app is already added." };
      const problem = problemWith(record);
      if (problem) return { ok: false, error: problem };
      save([...records.filter((r) => r.id !== record.id), { id: record.id, baseUrl: record.baseUrl, network: record.network, ...(record.allowedAddresses ? { allowedAddresses: record.allowedAddresses } : {}), ...(record.timeoutMs ? { timeoutMs: record.timeoutMs } : {}), enabled: record.enabled }]);
      return { ok: true };
    },

    update(id, change) {
      if (pinnedIds.has(id)) return { ok: false, error: PINNED };
      const current = find(id);
      if (!current) return { ok: false, error: "That app is not added." };
      const next = { ...current, ...change };
      const problem = problemWith(next);
      if (problem) return { ok: false, error: problem };
      save(records.map((r) => (r.id === id ? next : r)));
      return { ok: true };
    },

    setEnabled(id, enabled) {
      if (pinnedIds.has(id)) return { ok: false, error: PINNED };
      if (!find(id)) return { ok: false, error: "That app is not added." };
      save(records.map((r) => (r.id === id ? { ...r, enabled } : r)));
      return { ok: true };
    },

    remove(id) {
      if (pinnedIds.has(id)) return { ok: false, error: PINNED };
      if (!find(id)) return { ok: false, error: "That app is not added." };
      save(records.filter((r) => r.id !== id));
      return { ok: true };
    },
  };
}
