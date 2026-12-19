import { readFileSync } from "node:fs";
import type { Config } from "../config/schema.ts";
import { parseManifest } from "./manifest.ts";
import type { Install } from "./engine.ts";

/** Reads the manifest of every configured connector and refuses an invalid, duplicated or unsafe install. */
export function loadInstalls(entries: Config["connectors"]): Install[] {
  const installs: Install[] = entries.map((entry) => {
    const parsed = parseManifest(JSON.parse(readFileSync(entry.manifestPath, "utf8")));
    if (!parsed.ok) throw new Error(`connector ${entry.manifestPath} is invalid: ${parsed.errors.join("; ")}`);
    return {
      manifest: parsed.manifest,
      baseUrl: entry.baseUrl,
      network: entry.network,
      ...(entry.allowedAddresses ? { allowedAddresses: entry.allowedAddresses } : {}),
      ...(entry.timeoutMs ? { timeoutMs: entry.timeoutMs } : {}),
    };
  });
  const ids = new Set<string>();
  for (const install of installs) {
    if (ids.has(install.manifest.id)) throw new Error(`connector "${install.manifest.id}" is installed twice`);
    ids.add(install.manifest.id);
    if (install.network === "internet" && !install.baseUrl.startsWith("https://")) {
      throw new Error(`connector "${install.manifest.id}" is on the internet and must use https`);
    }
  }
  return installs;
}
