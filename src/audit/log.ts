import { appendFileSync, chmodSync, mkdirSync, renameSync, statSync } from "node:fs";
import { dirname } from "node:path";
import { scrubDeep, secretForms } from "../secrets/scrub.ts";

export interface AuditEvent {
  kind: string;
  tool?: string;
  connector?: string;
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
  /** When the file passes this size it becomes `<path>.1` and a new file starts. Default 5 MB. */
  maxBytes?: number;
}

/** Append-only JSON lines, private to the owner. Secret values never reach the file. */
export function createAuditLog(path: string, options: AuditOptions = {}): AuditLog {
  const now = options.now ?? Date.now;
  return {
    record(event) {
      mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
      const clean = scrubDeep({ time: new Date(now()).toISOString(), ...event }, secretForms(options.secrets?.() ?? []));
      const line = JSON.stringify(clean);
      rotateIfBig(path, options.maxBytes ?? 5_000_000);
      appendFileSync(path, `${line}\n`, { mode: 0o600 });
      chmodSync(path, 0o600);
    },
  };
}

function rotateIfBig(path: string, maxBytes: number): void {
  try {
    if (statSync(path).size > maxBytes) renameSync(path, `${path}.1`);
  } catch {
    // no file yet
  }
}
