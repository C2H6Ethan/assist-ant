import { appendFileSync, chmodSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";

export interface AuditEvent {
  kind: string;
  tool?: string;
  pack?: string;
  op?: string;
  outcome: string;
  detail?: unknown;
}

export interface AuditLog {
  /** Throws when the line cannot be written: the caller must then refuse the action. */
  record(event: AuditEvent): void;
}

export interface AuditOptions {
  now?: () => number;
  /** Current secret values to blank out of every line. */
  secrets?: () => string[];
}

/** Append-only JSON lines, private to the owner. Secret values never reach the file. */
export function createAuditLog(path: string, options: AuditOptions = {}): AuditLog {
  const now = options.now ?? Date.now;
  return {
    record(event) {
      mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
      let line = JSON.stringify({ time: new Date(now()).toISOString(), ...event });
      for (const secret of options.secrets?.() ?? []) {
        if (secret.length > 0) line = line.split(JSON.stringify(secret).slice(1, -1)).join("[redacted]");
      }
      appendFileSync(path, `${line}\n`, { mode: 0o600 });
      chmodSync(path, 0o600);
    },
  };
}
