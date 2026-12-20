import { createHash, createHmac, randomBytes } from "node:crypto";
import { writeAtomic } from "../storage/atomic-file.ts";
import { readJson } from "../storage/json-file.ts";

/** What is kept of a session. Neither the cookie nor the form token can be worked out from it (research.md, login length). */
interface Entry {
  until: number;
  /** Remembered sessions are written down, so a restart or update does not log the owner out. */
  kept: boolean;
}

export interface Sessions {
  /** A new session id, to be handed to the browser. It is not stored. */
  start(lifetimeMs: number, keep: boolean): string;
  /** The token for this session's forms, or undefined when there is no such session. */
  find(sessionId: string): { csrf: string } | undefined;
  end(sessionId: string): void;
  endAll(): void;
}

const MAX_KEPT = 20;
const fingerprint = (sessionId: string): string => createHash("sha256").update(sessionId).digest("hex");
/** Made from the id the browser holds, so it survives a restart without being stored. */
const formToken = (sessionId: string): string => createHmac("sha256", sessionId).update("csrf").digest("base64url");

/** `login` tells which login a saved session belongs to: after a reset or a new password the old ones count for nothing. */
export function createSessions({ file, now, login }: { file: string; now: () => number; login: () => string | undefined }): Sessions {
  const saved = readJson<{ login?: unknown; sessions?: unknown }>(file, {});
  const entries = new Map<string, Entry>(
    login() !== undefined && saved.login === login() && Array.isArray(saved.sessions)
      ? (saved.sessions as { id?: unknown; until?: unknown }[]).flatMap((s) => (typeof s?.id === "string" && typeof s.until === "number" ? [[s.id, { until: s.until, kept: true }] as const] : []))
      : [],
  );
  const persist = (): void => {
    const sessions = [...entries].filter(([, e]) => e.kept && now() < e.until).slice(-MAX_KEPT);
    writeAtomic(file, JSON.stringify({ login: login(), sessions: sessions.map(([id, e]) => ({ id, until: e.until })) }));
  };

  // A file left from another login (or from before a reset) is emptied, so putting that login back revives nothing.
  if (entries.size === 0 && Array.isArray(saved.sessions) && saved.sessions.length > 0) persist();

  return {
    start(lifetimeMs, keep) {
      const sessionId = randomBytes(32).toString("base64url");
      entries.set(fingerprint(sessionId), { until: now() + lifetimeMs, kept: keep });
      if (keep) persist();
      return sessionId;
    },
    find(sessionId) {
      const id = fingerprint(sessionId);
      const entry = entries.get(id);
      if (!entry) return undefined;
      if (now() >= entry.until) {
        entries.delete(id);
        return undefined;
      }
      return { csrf: formToken(sessionId) };
    },
    end(sessionId) {
      const id = fingerprint(sessionId);
      const entry = entries.get(id);
      if (!entry) return;
      entries.delete(id);
      try {
        persist();
      } catch (error) {
        entries.set(id, entry); // not saved as ended: it would be back after a restart, so it has not ended
        throw error;
      }
    },
    endAll() {
      entries.clear();
      persist();
    },
  };
}
