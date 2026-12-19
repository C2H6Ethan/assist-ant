import type { SecretStore } from "../secrets/store.ts";
import { checkConnection, locate, type CheckResult } from "./check.ts";
import type { Done, InstallStore } from "./install-store.ts";
import type { HttpClient, Install, Resolver, SecretReader } from "./request.ts";

export type PrepareResult = { ok: true; network: "lan" | "internet"; allowedAddresses?: string[] } | { ok: false; field: "address" | "key" | "app"; problem: string };
export type StatusResult = CheckResult | { ok: false; reason: "not_added" };

export interface ConnectorSetup {
  /** Checks the address and the key of an app that is not on yet. The key is saved only when both work. Nothing is turned on. */
  prepare(input: { id: string; baseUrl: string; key: string }): Promise<PrepareResult>;
  /** Where an address leads, for the turn-on step. */
  where(baseUrl: string): ReturnType<typeof locate>;
  /** Checks a new address of an app that is on, with its saved key. Saves nothing. */
  checkAddress(id: string, baseUrl: string): Promise<PrepareResult>;
  /** Asks an app that is on one harmless question, with the saved key. */
  status(id: string): Promise<StatusResult>;
  /** Saves a new key only when the app accepts it. */
  replaceKey(id: string, key: string): Promise<Done>;
  /** The app goes out of use; its address and key stay. */
  turnOff(id: string): Done;
  /** The app and its key are deleted. */
  remove(id: string): Done;
}

export interface ConnectorSetupDeps {
  store: InstallStore;
  secrets: SecretStore;
  http: HttpClient;
  resolve: Resolver;
}

/** A key goes into a request header, so it must be plain visible characters: no space, no line break. */
const KEY_SHAPE = /^[\x21-\x7E]{8,512}$/;

const KEY_TEXT = "That does not look like a key. Copy it again, with nothing before or after it.";

export function createConnectorSetup(deps: ConnectorSetupDeps): ConnectorSetup {
  const { store, secrets } = deps;
  const candidate = (id: string, name: string, key: string): SecretReader => ({ get: (c, n) => (c === id && n === name ? key : secrets.get(c, n)), allValues: () => [key] });
  const nameOf = (id: string): string => store.catalogue().find((c) => c.id === id)?.name ?? id;

  const refusal = (reason: Exclude<CheckResult, { ok: true }>["reason"], app: string): { field: "address" | "key"; problem: string } => {
    switch (reason) {
      case "key_refused":
        return { field: "key", problem: `${app} did not accept this key. Copy it again, with nothing before or after it.` };
      case "address_not_allowed":
        return { field: "address", problem: "AssistAnt may not use that address." };
      case "not_this_app":
        return { field: "address", problem: `Something answered at this address, but it does not look like ${app}. Check the address.` };
      default:
        return { field: "address", problem: `AssistAnt can’t reach ${app} at this address. Open it in your browser to check that it is right and ${app} is running.` };
    }
  };

  return {
    async prepare({ id, baseUrl, key }) {
      const entry = store.catalogue().find((c) => c.id === id);
      if (!entry) return { ok: false, field: "app", problem: "That app is not in the catalogue." };
      const manifest = entry.manifest;
      if (manifest.secrets.length > 1) return { ok: false, field: "app", problem: `${entry.name} needs more than one key, which is not supported yet.` };
      const needsKey = manifest.auth.type !== "none";
      if (needsKey && !KEY_SHAPE.test(key)) return { ok: false, field: "key", problem: KEY_TEXT };

      const where = await locate(baseUrl.trim(), deps.resolve);
      if (!where.ok) return { ok: false, field: "address", problem: where.error };
      const install: Install = { manifest, baseUrl: baseUrl.trim(), network: where.network, ...(where.network === "lan" ? { allowedAddresses: where.allowedAddresses } : {}) };
      const secretName = manifest.auth.type === "none" ? undefined : manifest.auth.secret;
      const reader = secretName ? candidate(id, secretName, key) : secrets;
      const checked = await checkConnection({ secrets: reader, http: deps.http, resolve: deps.resolve }, install);
      if (!checked.ok) return { ok: false, ...refusal(checked.reason, entry.name) };
      if (secretName) secrets.set(id, secretName, key);
      return where.network === "lan" ? { ok: true, network: "lan", allowedAddresses: where.allowedAddresses } : { ok: true, network: "internet" };
    },

    where: (baseUrl) => locate(baseUrl.trim(), deps.resolve),

    async checkAddress(id, baseUrl) {
      const entry = store.catalogue().find((c) => c.id === id);
      const current = store.installs().find((i) => i.manifest.id === id);
      if (!entry || !current) return { ok: false, field: "app", problem: "That app is not on." };
      const where = await locate(baseUrl.trim(), deps.resolve);
      if (!where.ok) return { ok: false, field: "address", problem: where.error };
      const install: Install = { manifest: entry.manifest, baseUrl: baseUrl.trim(), network: where.network, ...(where.network === "lan" ? { allowedAddresses: where.allowedAddresses } : {}) };
      const checked = await checkConnection({ secrets, http: deps.http, resolve: deps.resolve }, install);
      if (!checked.ok) return { ok: false, ...refusal(checked.reason, entry.name) };
      return where.network === "lan" ? { ok: true, network: "lan", allowedAddresses: where.allowedAddresses } : { ok: true, network: "internet" };
    },

    async status(id) {
      const install = store.installs().find((i) => i.manifest.id === id);
      if (!install) return { ok: false, reason: "not_added" };
      return checkConnection({ secrets, http: deps.http, resolve: deps.resolve }, install);
    },

    async replaceKey(id, key) {
      const install = store.installs().find((i) => i.manifest.id === id);
      const auth = install?.manifest.auth;
      if (!install || !auth || auth.type === "none") return { ok: false, error: "That app is not on." };
      if (!KEY_SHAPE.test(key)) return { ok: false, error: KEY_TEXT };
      const checked = await checkConnection({ secrets: candidate(id, auth.secret, key), http: deps.http, resolve: deps.resolve }, install);
      if (!checked.ok) {
        const refused = refusal(checked.reason, nameOf(id));
        return { ok: false, error: checked.reason === "key_refused" ? `${nameOf(id)} did not accept this key either. Copy it again, with nothing before or after it. The old key is still saved.` : refused.problem };
      }
      secrets.set(id, auth.secret, key);
      return { ok: true };
    },

    turnOff: (id) => store.setEnabled(id, false),

    remove(id) {
      const done = store.remove(id);
      if (done.ok) secrets.removeConnector(id);
      return done;
    },
  };
}
