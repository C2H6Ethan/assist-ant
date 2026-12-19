import { classifyAddress, isLoopback } from "./egress.ts";
import { createConnectorEngine } from "./engine.ts";
import type { Manifest } from "./manifest.ts";
import type { ConnectorEngineDeps, Install, Resolver } from "./request.ts";

export type Located = { ok: true; network: "lan"; allowedAddresses: string[] } | { ok: true; network: "internet" } | { ok: false; error: string };

/**
 * Works out from the owner's address where the app is. Home-network addresses become the only ones it may reach;
 * public ones need https; loopback, link-local and mixed answers are refused.
 */
export async function locate(baseUrl: string, resolve: Resolver): Promise<Located> {
  let url: URL;
  try {
    url = new URL(baseUrl);
  } catch {
    return { ok: false, error: "That is not a web address. It should start with http:// or https://." };
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return { ok: false, error: "The address must start with http:// or https://." };
  if (url.username || url.password) return { ok: false, error: "The address must not contain a name or password." };
  let addresses: string[];
  try {
    addresses = await resolve(url.hostname.replace(/^\[|\]$/g, ""));
  } catch {
    addresses = [];
  }
  if (addresses.length === 0) return { ok: false, error: "AssistAnt cannot find that address. Check the spelling." };
  // Loopback would be this very program or its own computer, never the app the owner means.
  if (addresses.some(isLoopback)) return { ok: false, error: "AssistAnt may not use that address." };
  const kinds = new Set(addresses.map(classifyAddress));
  if (kinds.has("forbidden")) return { ok: false, error: "AssistAnt may not use that address." };
  if (kinds.size > 1) return { ok: false, error: "That name points to both home-network and internet addresses, so AssistAnt will not use it." };
  if (kinds.has("private")) return { ok: true, network: "lan", allowedAddresses: [...new Set(addresses)] };
  if (url.protocol !== "https:") return { ok: false, error: "An app on the internet must use an address that starts with https://." };
  return { ok: true, network: "internet" };
}

/** The first read that needs no input, used to see whether the app answers and accepts the key. */
export const readForCheck = (manifest: Manifest): Manifest["reads"][number] | undefined => manifest.reads.find((op) => Object.values(op.params).every((p) => !p.required));

export type CheckResult = { ok: true } | { ok: false; reason: "unreachable" | "key_refused" | "address_not_allowed" | "not_this_app" };

/** Asks the app one harmless read through the normal engine, so every address and secret rule applies to the check too. */
export async function checkConnection(deps: Omit<ConnectorEngineDeps, "installs">, install: Install): Promise<CheckResult> {
  const op = readForCheck(install.manifest);
  if (!op) return { ok: false, reason: "not_this_app" };
  if (install.manifest.auth.type !== "none" && deps.secrets.get(install.manifest.id, install.manifest.auth.secret) === undefined) return { ok: false, reason: "key_refused" };
  const engine = createConnectorEngine({ ...deps, installs: () => [install] });
  let result;
  try {
    result = await engine.read({ connector: install.manifest.id, op: op.id, params: {} });
  } catch {
    return { ok: false, reason: "unreachable" };
  }
  if (result.ok) return { ok: true };
  if (/status 40[13]\b/.test(result.error)) return { ok: false, reason: "key_refused" };
  if (/may not reach/.test(result.error)) return { ok: false, reason: "address_not_allowed" };
  if (/status \d+|did not answer with JSON/.test(result.error)) return { ok: false, reason: "not_this_app" };
  return { ok: false, reason: "unreachable" };
}
