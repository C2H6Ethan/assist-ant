import { classifyAddress, isLoopback, parseAppAddress } from "./egress.ts";
import { createConnectorEngine } from "./engine.ts";
import type { Manifest } from "./manifest.ts";
import type { ConnectorEngineDeps, Install, Resolver } from "./request.ts";

export type Located = { ok: true; network: "lan"; allowedAddresses: string[] } | { ok: true; network: "internet" } | { ok: false; error: string };

/**
 * Works out from the owner's address where the app is. Home-network addresses become the only ones it may reach;
 * public ones need https; loopback, link-local and mixed answers are refused.
 */
export async function locate(baseUrl: string, resolve: Resolver): Promise<Located> {
  const parsed = parseAppAddress(baseUrl);
  if (!parsed.ok) return parsed;
  const { url } = parsed;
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

/** A look-up can be tried when it needs no values, or comes with example ones. */
const canTry = (op: Manifest["reads"][number]): boolean => op.example !== undefined || Object.values(op.params).every((p) => !p.required);

/** The first read that needs no input, used to see whether the app answers and accepts the key. */
export const readForCheck = (manifest: Manifest): Manifest["reads"][number] | undefined => manifest.reads.find(canTry);

export type CheckResult = { ok: true } | { ok: false; reason: "unreachable" | "key_refused" | "address_not_allowed" | "not_this_app" };

/** Asks the app one harmless read through the normal engine, so every address and secret rule applies to the check too. */
export async function checkConnection(deps: Omit<ConnectorEngineDeps, "installs">, install: Install): Promise<CheckResult> {
  const op = readForCheck(install.manifest);
  if (!op) return { ok: false, reason: "not_this_app" };
  if (install.manifest.auth.type !== "none" && deps.secrets.get(install.manifest.id, install.manifest.auth.secret) === undefined) return { ok: false, reason: "key_refused" };
  const engine = createConnectorEngine({ ...deps, installs: () => [install] });
  let result;
  try {
    result = await engine.read({ connector: install.manifest.id, op: op.id, params: op.example ?? {} });
  } catch {
    return { ok: false, reason: "unreachable" };
  }
  if (result.ok) return { ok: true };
  if (/status 40[13]\b/.test(result.error)) return { ok: false, reason: "key_refused" };
  if (/may not reach/.test(result.error)) return { ok: false, reason: "address_not_allowed" };
  if (/status \d+|did not answer with JSON/.test(result.error)) return { ok: false, reason: "not_this_app" };
  return { ok: false, reason: "unreachable" };
}

export interface FailedRead {
  id: string;
  description: string;
  problem: string;
}

/** Tries every look-up once, so the owner hears about a broken one now and not at first use. A change is never tried. */
export async function tryReads(deps: Omit<ConnectorEngineDeps, "installs">, install: Install): Promise<FailedRead[]> {
  const engine = createConnectorEngine({ ...deps, installs: () => [install] });
  const results = await Promise.all(
    install.manifest.reads.filter(canTry).map(async (op): Promise<FailedRead[]> => {
      const fail = (problem: string) => [{ id: op.id, description: op.description, problem }];
      try {
        const result = await engine.read({ connector: install.manifest.id, op: op.id, params: op.example ?? {} });
        return result.ok ? [] : fail(result.error);
      } catch {
        return fail("it did not answer");
      }
    }),
  );
  return results.flat();
}
