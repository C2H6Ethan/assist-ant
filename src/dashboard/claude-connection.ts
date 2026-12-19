import { readFileSync } from "node:fs";
import { createCredentialCheck, type CredentialVerdict } from "../agent/check-credential.ts";
import type { SecretStore } from "../secrets/store.ts";
import type { ClaudeConnection, ClaudeKind } from "./server.ts";

export interface ClaudeConnectionDeps {
  store: SecretStore;
  /** The token file of an install from before the Dashboard. Used only while nothing is saved in the store. */
  legacyTokenFile?: string;
  check?: (env: Record<string, string>) => Promise<CredentialVerdict>;
}

/** The credential as the agent process needs it, read fresh on every call so a key saved in the Dashboard works at once. */
export interface ClaudeCredential extends ClaudeConnection {
  env(): Record<string, string>;
}

const VARIABLE: Record<ClaudeKind, string> = { subscription: "CLAUDE_CODE_OAUTH_TOKEN", api: "ANTHROPIC_API_KEY" };
const KINDS: ClaudeKind[] = ["subscription", "api"];

export function createClaudeConnection({ store, legacyTokenFile, check = createCredentialCheck() }: ClaudeConnectionDeps): ClaudeCredential {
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

  return {
    check: (kind, value) => check({ [VARIABLE[kind]]: value }),
    status() {
      const found = current();
      return found ? { connected: true, kind: found.kind } : { connected: false };
    },
    save(kind, value) {
      store.set("claude", kind, value);
      for (const other of KINDS) if (other !== kind) store.remove("claude", other);
    },
    env() {
      const found = current();
      return found ? { [VARIABLE[found.kind]]: found.value } : {};
    },
  };
}
