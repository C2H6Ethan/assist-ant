import type { SecretStore } from "../secrets/store.ts";
import { checkConnection, locate, tryReads, type CheckResult, type FailedRead } from "./check.ts";
import type { Done, InstallStore } from "./install-store.ts";
import type { HttpClient, Install, Resolver, SecretReader } from "./request.ts";

export type SetupField = "address" | "key" | "app" | `v_${string}`;
export type PrepareResult = ({ ok: true; failed?: FailedRead[] } & Placement) | { ok: false; field: SetupField; problem: string };
export type StageResult = ({ ok: true; baseUrl: string; values?: Record<string, string>; keep(): void } & Placement) | { ok: false; error: string };

/** Where an app lives. Only an app on the home network carries the addresses it may use. */
export interface Placement {
  network: "lan" | "internet";
  allowedAddresses?: string[] | undefined;
}

/** The `allowedAddresses` part of a placement, or nothing for an app on the internet. */
export const addressesOf = (place: Placement): { allowedAddresses?: string[] } => (place.network === "lan" && place.allowedAddresses ? { allowedAddresses: place.allowedAddresses } : {});

export interface ConnectorSetup {
  /** Checks the address and the key of an app that is not on yet. Nothing is saved and nothing is turned on: the checked address and key wait in memory for `stage`. */
  prepare(input: { id: string; baseUrl: string; key: string; values?: Record<string, string> }): Promise<PrepareResult>;
  /** The turn-on step: returns the address that was checked, and `keep`, which saves the checked key. Call `keep` only once the turn-on is really waiting for approval, so a refused attempt cannot replace the key of one that is. Only works for ten minutes after a successful `prepare`. */
  stage(id: string): StageResult;
  /** Works out where a new address of an app that is on leads. Sends nothing to it, so the saved key stays put until the change is approved. */
  checkAddress(id: string, baseUrl: string): Promise<PrepareResult>;
  /** Asks an app that is on one harmless question, with the saved key. Undefined when the app is not on. */
  status(id: string): Promise<CheckResult | undefined>;
  /** Saves a new key only when the app accepts it. */
  replaceKey(id: string, key: string): Promise<Done>;
  /** The app goes out of use; its address and key stay. */
  turnOff(id: string): Done;
  /** The app and its key are deleted. */
  remove(id: string): Done;
  /** Whether the helper a connector needs is installed. */
  helperReady(id: string): boolean;
}

export interface ConnectorSetupDeps {
  store: InstallStore;
  secrets: SecretStore;
  http: HttpClient;
  resolve: Resolver;
  now?: () => number;
  /** The key of an installed helper, by the name in its manifest. */
  helperKey?: (name: string) => string | undefined;
  /** How long one check may take in all. */
  deadlineMs?: number;
}

const PENDING_MS = 10 * 60_000;
const STATUS_MS = 60_000;
const DEADLINE_MS = 8_000;
interface Pending {
  /** What was checked. A draft written again in between must be checked again. */
  manifest: string;
  baseUrl: string;
  key: string | undefined;
  values: Record<string, string> | undefined;
  network: "lan" | "internet";
  allowedAddresses: string[] | undefined;
  at: number;
}

/** A key goes into a request header, so it must be plain visible characters: no space, no line break. */
const KEY_SHAPE = /^[\x21-\x7E]{8,512}$/;

/** A key that goes into the address may not change it: no slash, question mark or hash. */
const PATH_KEY_SHAPE = /^(?!.*\.\.)[A-Za-z0-9_:.~-]{8,512}$/;
const keyShape = (auth: { type: string }): RegExp => (auth.type === "path" ? PATH_KEY_SHAPE : KEY_SHAPE);
/** What the owner types for an asked value goes into an address or a message body as it is. */
const VALUE_SHAPE = /^(?!\.{1,2}$)[A-Za-z0-9_@:.-]{1,100}$/;

const KEY_TEXT = "That does not look like a key. Copy it again, with nothing before or after it.";

export function createConnectorSetup(deps: ConnectorSetupDeps): ConnectorSetup {
  const { store, secrets } = deps;
  const now = deps.now ?? Date.now;
  const pending = new Map<string, Pending>();
  const seen = new Map<string, { result: CheckResult; baseUrl: string; at: number }>();
  let changes = 0; // counts key changes and removals, so an answer asked for before one is not kept
  const deadline = deps.deadlineMs ?? DEADLINE_MS;
  const isProtected = (id: string): boolean => store.records().some((r) => r.id === id && (r.fixed || r.enabled));
  const candidate = (id: string, name: string, key: string): SecretReader => ({ get: (c, n) => (c === id && n === name ? key : secrets.get(c, n)), allValues: () => [key] });
  const forget = (id: string): void => {
    changes += 1;
    seen.delete(id);
  };
  const check = (reader: SecretReader, install: Install): Promise<CheckResult> => {
    const timeout = new Promise<CheckResult>((done) => setTimeout(() => done({ ok: false, reason: "unreachable" }), deadline).unref());
    return Promise.race([checkConnection({ secrets: reader, http: deps.http, resolve: deps.resolve }, install), timeout]);
  };
  const helperOf = (id: string) => store.catalogue().find((c) => c.id === id && !c.draft)?.manifest.helper;
  const helperKey = (id: string): string | undefined => {
    const helper = helperOf(id);
    return helper && deps.helperKey?.(helper.key);
  };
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
    async prepare({ id, baseUrl: sent, key: sentKey, values = {} }) {
      pending.delete(id);
      // A helper's address and key come from the installation, never from a form.
      const helper = helperOf(id);
      const baseUrl = helper?.address ?? sent;
      const typed = helper ? (helperKey(id) ?? "") : sentKey;
      if (helper && !typed) return { ok: false, field: "app", problem: `The ${nameOf(id)} helper is not installed on this computer yet.` };
      const entry = store.catalogue().find((c) => c.id === id);
      if (!entry) return { ok: false, field: "app", problem: "That app is not in the catalogue." };
      if (isProtected(id)) return { ok: false, field: "app", problem: `${entry.name} is already on. Change its key or address on its own page.` };
      const manifest = entry.manifest;
      if (manifest.secrets.length > 1) return { ok: false, field: "app", problem: `${entry.name} needs more than one key, which is not supported yet.` };
      const needsKey = manifest.auth.type !== "none";
      const secretName = manifest.auth.type === "none" ? undefined : manifest.auth.secret;
      // Nothing typed: the saved key is used again, but only at the address it was saved for.
      const saved = store.records().some((r) => r.id === id && r.baseUrl === baseUrl.trim()) && secretName ? secrets.get(id, secretName) : undefined;
      const key = typed || (saved ?? "");
      if (needsKey && !keyShape(manifest.auth).test(key)) return { ok: false, field: "key", problem: KEY_TEXT };
      const asked: Record<string, string> = {};
      for (const { name, label } of manifest.asked ?? []) {
        const value = (values[name] ?? "").trim();
        if (!VALUE_SHAPE.test(value)) return { ok: false, field: `v_${name}`, problem: `Fill in ${label}: letters, digits and - _ . : @ only.` };
        asked[name] = value;
      }
      const owned = manifest.asked?.length ? { values: asked } : {};

      const where = await locate(baseUrl.trim(), deps.resolve);
      if (!where.ok) return { ok: false, field: "address", problem: where.error };
      const install: Install = { manifest, baseUrl: baseUrl.trim(), network: where.network, ...addressesOf(where), ...owned };
      const reader = secretName ? candidate(id, secretName, key) : secrets;
      const checked = await check(reader, install);
      if (!checked.ok) {
        if (helper) return { ok: false, field: "app", problem: `The ${entry.name} helper is installed but does not answer. Run its command again: ${helper.command}` };
        return { ok: false, ...refusal(checked.reason, entry.name) };
      }
      pending.set(id, { manifest: JSON.stringify(manifest), baseUrl: baseUrl.trim(), key: secretName ? key : undefined, values: owned.values, network: where.network, allowedAddresses: addressesOf(where).allowedAddresses, at: now() });
      // A connector nobody reviewed has every look-up tried, so a broken one shows before it is turned on.
      const failed = entry.draft ? await tryReads({ secrets: reader, http: deps.http, resolve: deps.resolve }, install) : [];
      // What passed is kept, turned off, so leaving the page loses nothing. Turning it on is still the owner's own approval.
      if (!failed.length) {
        const added = store.add({ id, baseUrl: baseUrl.trim(), network: where.network, ...addressesOf(where), ...owned, enabled: false });
        if (added.ok && secretName) secrets.set(id, secretName, key);
      }
      return { ok: true, network: where.network, ...addressesOf(where), ...(failed.length ? { failed } : {}) };
    },

    stage(id) {
      const wait = pending.get(id);
      pending.delete(id);
      if (!wait || now() - wait.at > PENDING_MS) return { ok: false, error: helperOf(id) ? "That check has run out. Check it again." : "That check has run out. Enter the address and key again." };
      const entry = store.catalogue().find((c) => c.id === id);
      if (!entry || isProtected(id)) return { ok: false, error: "That app is already on." };
      if (JSON.stringify(entry.manifest) !== wait.manifest) return { ok: false, error: "That connector changed since it was checked. Check it again." };
      const auth = entry.manifest.auth;
      const keep = (): void => {
        if (auth.type !== "none" && wait.key !== undefined) secrets.set(id, auth.secret, wait.key);
      };
      return { ok: true, baseUrl: wait.baseUrl, network: wait.network, ...addressesOf(wait), ...(wait.values ? { values: wait.values } : {}), keep };
    },

    async checkAddress(id, baseUrl) {
      const entry = store.catalogue().find((c) => c.id === id);
      const row = store.records().find((r) => r.id === id);
      if (!entry || !row?.enabled || row.fixed || helperOf(id)) return { ok: false, field: "app", problem: "That app’s address can’t be changed here." };
      const where = await locate(baseUrl.trim(), deps.resolve);
      if (!where.ok) return { ok: false, field: "address", problem: where.error };
      return { ok: true, network: where.network, ...addressesOf(where) };
    },

    async status(id) {
      const install = store.installs().find((i) => i.manifest.id === id);
      if (!install) return undefined;
      const last = seen.get(id);
      if (last && last.baseUrl === install.baseUrl && now() - last.at < STATUS_MS) return last.result;
      const before = changes;
      const result = await check(secrets, install);
      if (before === changes) seen.set(id, { result, baseUrl: install.baseUrl, at: now() });
      return result;
    },

    async replaceKey(id, key) {
      const install = store.installs().find((i) => i.manifest.id === id);
      const auth = install?.manifest.auth;
      if (!install || !auth || auth.type === "none" || helperOf(id) || store.records().find((r) => r.id === id)?.fixed) return { ok: false, error: "That app’s key can’t be changed here." };
      if (!keyShape(auth).test(key)) return { ok: false, error: KEY_TEXT };
      const checked = await check(candidate(id, auth.secret, key), install);
      if (!checked.ok) {
        const refused = refusal(checked.reason, nameOf(id));
        return { ok: false, error: checked.reason === "key_refused" ? `${nameOf(id)} did not accept this key either. Copy it again, with nothing before or after it. The old key is still saved.` : refused.problem };
      }
      secrets.set(id, auth.secret, key);
      forget(id);
      return { ok: true };
    },

    helperReady: (id) => helperKey(id) !== undefined,

    turnOff(id) {
      forget(id);
      return store.setEnabled(id, false);
    },

    remove(id) {
      forget(id);
      const done = store.remove(id);
      if (done.ok) secrets.removeConnector(id);
      return done;
    },
  };
}
