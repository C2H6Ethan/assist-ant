import { parseAppAddress } from "./egress.ts";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { writeAtomic } from "../storage/atomic-file.ts";
import { readJson } from "../storage/json-file.ts";
import type { Drafts } from "./drafts.ts";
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
  /** What the owner typed for the manifest's `asked` values, such as where messages go. */
  values?: Record<string, string> | undefined;
  enabled: boolean;
  /** The record belongs to a drafted connector, so it never applies to a shipped one of the same name. */
  drafted?: boolean | undefined;
}

export interface CatalogueEntry {
  id: string;
  /** The short name, such as "Sonarr". */
  name: string;
  summary: string;
  keyHelp: string;
  exampleAddress: string;
  manifest: Manifest;
  /** Set when the assistant drafted it: the address it was drafted for. */
  draft?: { baseUrl: string };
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
  /** Drops a record whose connector is gone, so it cannot come back to life with a new one of that name. True when there was one. */
  discardLeftover(id: string): boolean;
}

export interface InstallStoreDeps {
  /** `connectors.json` in the data folder. */
  file: string;
  /** The shipped folder of reviewed manifests. */
  catalogueDir: string;
  /** Apps pinned in the config file, already checked. */
  configured: Install[];
  /** Connectors the assistant drafted. They join the catalogue. */
  drafts?: Drafts;
}

const ID = /^[a-z][a-z0-9_]{0,39}$/;
const PINNED = "That app is set in the config file, so it can only be changed there.";

const entryOf = (manifest: Manifest): CatalogueEntry => ({
  id: manifest.id,
  name: manifest.name ?? manifest.title,
  summary: manifest.summary ?? "",
  keyHelp: manifest.keyHelp ?? "Copy the key from the app's settings.",
  exampleAddress: manifest.exampleAddress ?? "http://192.168.1.20:8080",
  manifest,
});

/** Loads every valid manifest of the catalogue folder. A file that does not pass the manifest rules is left out. */
function loadCatalogue(dir: string): CatalogueEntry[] {
  return readdirSync(dir)
    .filter((name) => name.endsWith(".json"))
    .sort()
    .flatMap((name) => {
      try {
        const parsed = parseManifest(JSON.parse(readFileSync(join(dir, name), "utf8")));
        return parsed.ok && `${parsed.manifest.id}.json` === name ? [entryOf(parsed.manifest)] : [];
      } catch {
        return [];
      }
    });
}

/** The reason an address or network choice is not allowed, or undefined when it is fine. */
function problemWith(record: Pick<InstallRecord, "baseUrl" | "network" | "allowedAddresses">): string | undefined {
  const parsed = parseAppAddress(record.baseUrl);
  if (!parsed.ok) return parsed.error;
  if (record.network === "internet" && parsed.url.protocol !== "https:") return "An app on the internet must use https://.";
  if (record.network === "lan" && (record.allowedAddresses?.length ?? 0) === 0) return "A home-network app needs the addresses you confirmed.";
  return undefined;
}

export function createInstallStore(deps: InstallStoreDeps): InstallStore {
  const shipped = loadCatalogue(deps.catalogueDir);
  const drafted = (): CatalogueEntry[] =>
    (deps.drafts?.list() ?? []).map((d) => ({ ...entryOf(d.manifest), draft: { baseUrl: d.baseUrl } }));
  const catalogue = (): CatalogueEntry[] => [...shipped, ...drafted()];
  const known = (id: string): CatalogueEntry | undefined => catalogue().find((entry) => entry.id === id);
  const pinnedIds = new Set(deps.configured.map((i) => i.manifest.id));

  const isRecord = (value: unknown): value is InstallRecord => {
    if (typeof value !== "object" || value === null) return false;
    const r = value as Record<string, unknown>;
    return typeof r["id"] === "string" && typeof r["baseUrl"] === "string" && (r["network"] === "lan" || r["network"] === "internet") && typeof r["enabled"] === "boolean" && problemWith(r as unknown as InstallRecord) === undefined;
  };
  const load = (): InstallRecord[] => {
    const parsed = readJson<{ installed?: unknown }>(deps.file, {});
    return Array.isArray(parsed.installed) ? parsed.installed.filter(isRecord).filter((r) => !pinnedIds.has(r.id)) : [];
  };
  let all = load();
  /** A record whose connector is gone (a deleted draft) stays in the file but counts for nothing. */
  const current = (): InstallRecord[] => all.filter((r) => {
    const entry = known(r.id);
    return entry !== undefined && (r.drafted === true) === (entry.draft !== undefined);
  });
  const save = (next: InstallRecord[]): void => {
    writeAtomic(deps.file, JSON.stringify({ installed: next }, null, 2));
    all = next;
  };
  const find = (id: string): InstallRecord | undefined => current().find((r) => r.id === id);

  /** A helper's address is the installation's own, whatever a saved record says, so its password goes nowhere else. */
  const place = (r: InstallRecord): Pick<Install, "baseUrl" | "network" | "allowedAddresses"> => {
    const helper = known(r.id)!.draft ? undefined : known(r.id)!.manifest.helper;
    if (helper) return { baseUrl: helper.address, network: "lan", allowedAddresses: [new URL(helper.address).hostname] };
    return { baseUrl: r.baseUrl, network: r.network, ...(r.allowedAddresses ? { allowedAddresses: r.allowedAddresses } : {}) };
  };
  const toInstall = (r: InstallRecord): Install => ({
    manifest: known(r.id)!.manifest,
    ...(known(r.id)!.draft ? { showRequest: true } : {}),
    ...place(r),
    ...(r.timeoutMs ? { timeoutMs: r.timeoutMs } : {}),
    ...(r.values ? { values: r.values } : {}),
  });

  return {
    installs: () => [...deps.configured, ...current().filter((r) => r.enabled).map(toInstall)],
    records: () => [
      ...deps.configured.map((i) => ({ id: i.manifest.id, name: i.manifest.name ?? i.manifest.title, baseUrl: i.baseUrl, network: i.network, allowedAddresses: i.allowedAddresses, enabled: true, fixed: true })),
      ...current().map((r) => ({ ...r, name: known(r.id)!.name, fixed: false })),
    ],
    catalogue,

    add(record) {
      if (!ID.test(record.id) || !known(record.id)) return { ok: false, error: "That app is not in the catalogue." };
      const existing = find(record.id);
      // An app that was turned off can be turned on again, with the address the owner checked this time.
      if (pinnedIds.has(record.id) || (existing && existing.enabled)) return { ok: false, error: "That app is already added." };
      const problem = problemWith(record);
      if (problem) return { ok: false, error: problem };
      save([...all.filter((r) => r.id !== record.id), { id: record.id, baseUrl: record.baseUrl, network: record.network, ...(record.allowedAddresses ? { allowedAddresses: record.allowedAddresses } : {}), ...(record.timeoutMs ? { timeoutMs: record.timeoutMs } : {}), ...(record.values ? { values: record.values } : {}), enabled: record.enabled, ...(known(record.id)!.draft ? { drafted: true } : {}) }]);
      return { ok: true };
    },

    update(id, change) {
      if (pinnedIds.has(id)) return { ok: false, error: PINNED };
      const record = find(id);
      if (!record) return { ok: false, error: "That app is not added." };
      const next = { ...record, ...change };
      const problem = problemWith(next);
      if (problem) return { ok: false, error: problem };
      save(all.map((r) => (r.id === id ? next : r)));
      return { ok: true };
    },

    setEnabled(id, enabled) {
      if (pinnedIds.has(id)) return { ok: false, error: PINNED };
      if (!find(id)) return { ok: false, error: "That app is not added." };
      save(all.map((r) => (r.id === id ? { ...r, enabled } : r)));
      return { ok: true };
    },

    discardLeftover(id) {
      if (current().some((r) => r.id === id) || !all.some((r) => r.id === id)) return false;
      save(all.filter((r) => r.id !== id));
      return true;
    },

    remove(id) {
      if (pinnedIds.has(id)) return { ok: false, error: PINNED };
      if (!find(id)) return { ok: false, error: "That app is not added." };
      save(all.filter((r) => r.id !== id));
      return { ok: true };
    },
  };
}
