import type { Executor, PendingAction } from "../confirm/confirmation.ts";
import { CHANGE_ADDRESS_KIND, NEW_VERSION_KIND, startedOnDashboard, TURN_ON_KIND } from "../confirm/dashboard-changes.ts";
import type { Drafts } from "../connectors/drafts.ts";
import type { InstallStore } from "../connectors/install-store.ts";
import type { SecretStore } from "../secrets/store.ts";

const FAILED = { ok: false as const, message: "That did not work. Nothing was changed." };

/** Reads the app, address and network of a Dashboard change, or undefined when any part is not what it should be. */
function readParams(action: PendingAction): { id: string; baseUrl: string; network: "lan" | "internet"; allowedAddresses?: string[]; values?: Record<string, string> } | undefined {
  const { id, baseUrl, network, allowedAddresses, values } = action.params;
  if (typeof id !== "string" || typeof baseUrl !== "string" || (network !== "lan" && network !== "internet")) return undefined;
  if (allowedAddresses !== undefined && (!Array.isArray(allowedAddresses) || !allowedAddresses.every((a) => typeof a === "string"))) return undefined;
  if (values !== undefined && (typeof values !== "object" || values === null || !Object.values(values).every((v) => typeof v === "string"))) return undefined;
  return { id, baseUrl, network, ...(allowedAddresses ? { allowedAddresses: allowedAddresses as string[] } : {}), ...(values ? { values: values as Record<string, string> } : {}) };
}

/** Runs a confirmed turn-on, address change or new version of a connector. Only the confirmation machinery calls this. */
export function createConnectorsExecutor(parts: { store: Pick<InstallStore, "add" | "update">; drafts: Pick<Drafts, "replace">; onChange: () => void }): Executor {
  return {
    async run(action) {
      if (action.kind === NEW_VERSION_KIND) {
        if (action.tier !== 3 || !parts.drafts.replace(action.params["manifest"], String(action.params["base"]))) return FAILED;
        parts.onChange();
        return { ok: true, message: `Done: ${action.summary}.` };
      }
      if (!startedOnDashboard(action)) return FAILED;
      const params = readParams(action);
      if (!params) return FAILED;
      let done;
      if (action.kind === TURN_ON_KIND) done = parts.store.add({ ...params, enabled: true });
      else if (action.kind === CHANGE_ADDRESS_KIND) done = parts.store.update(params.id, { baseUrl: params.baseUrl, network: params.network, allowedAddresses: params.allowedAddresses });
      else return FAILED;
      if (!done.ok) return FAILED;
      parts.onChange();
      return { ok: true, message: `Done: ${action.summary}.` };
    },
  };
}

/** A turn-on that was refused or ran out leaves the key it saved behind: delete it, unless the app has a record. */
export function forgetUnusedKey(action: PendingAction, parts: { store: Pick<InstallStore, "records">; secrets: Pick<SecretStore, "removeConnector"> }): void {
  if (action.kind !== TURN_ON_KIND || !startedOnDashboard(action)) return;
  const id = action.params["id"];
  if (typeof id !== "string" || parts.store.records().some((r) => r.id === id)) return;
  parts.secrets.removeConnector(id);
}
