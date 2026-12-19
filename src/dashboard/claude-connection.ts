import { readFileSync } from "node:fs";
import { createCredentialCheck, type CredentialVerdict } from "../agent/check-credential.ts";
import { writeAtomic } from "../storage/atomic-file.ts";
import { readJson } from "../storage/json-file.ts";
import type { SecretStore } from "../secrets/store.ts";
import type { ClaudeConnection, ClaudeKind } from "./server.ts";

export interface ClaudeConnectionDeps {
  store: SecretStore;
  /** The token file of an install from before the Dashboard. Used only while nothing is saved in the store. */
  legacyTokenFile?: string;
  /** Where the date of the last saved key is noted. A date is not a secret, so it is not kept with them. */
  stampFile?: string;
  now?: () => number;
  check?: (env: Record<string, string>) => Promise<CredentialVerdict>;
}

/** The credential as the agent process needs it, read fresh on every call so a key saved in the Dashboard works at once. */
export interface ClaudeCredential extends ClaudeConnection {
  env(): Record<string, string>;
}

const VARIABLE: Record<ClaudeKind, string> = { subscription: "CLAUDE_CODE_OAUTH_TOKEN", api: "ANTHROPIC_API_KEY" };
const KINDS: ClaudeKind[] = ["subscription", "api"];
/** `claude setup-token` makes a one-year key (code.claude.com/docs/en/authentication). Warn in its last month. */
const WARN_AFTER_MS = 335 * 86_400_000;

export function createClaudeConnection({ store, legacyTokenFile, stampFile, now = Date.now, check = createCredentialCheck() }: ClaudeConnectionDeps): ClaudeCredential {
  const legacy = (): string | undefined => {
    if (!legacyTokenFile) return undefined;
    try {
      return readFileSync(legacyTokenFile, "utf8").trim() || undefined;
    } catch {
      return undefined;
    }
  };
  const current = (): { kind: ClaudeKind; value: string } | undefined => {
    for (const kind of KINDS) {
      const value = store.get("claude", kind);
      if (value) return { kind, value };
    }
    const old = legacy();
    return old ? { kind: "subscription", value: old } : undefined;
  };

  const old = (): boolean => {
    const savedAt = stampFile ? readJson<{ savedAt?: unknown }>(stampFile, {}).savedAt : undefined;
    return typeof savedAt === "number" && now() - savedAt > WARN_AFTER_MS;
  };

  return {
    check: (kind, value) => check({ [VARIABLE[kind]]: value }),
    status() {
      const found = current();
      if (!found) return { connected: false };
      return { connected: true, kind: found.kind, ...(found.kind === "subscription" && old() ? { expiresSoon: true } : {}) };
    },
    save(kind, value) {
      store.set("claude", kind, value);
      if (stampFile) writeAtomic(stampFile, JSON.stringify({ savedAt: now() }));
      for (const other of KINDS) if (other !== kind) store.remove("claude", other);
    },
    env() {
      const found = current();
      return found ? { [VARIABLE[found.kind]]: found.value } : {};
    },
  };
}
