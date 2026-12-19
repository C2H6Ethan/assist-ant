import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { readJson } from "../storage/json-file.ts";
import { writeAtomic } from "../storage/atomic-file.ts";

const MIN_PASSWORD = 12;
const SESSION_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_WRONG = 5;
const LOCK_MS = 60_000;
const WRONG_ANSWER = "That name or password is not right.";

interface Stored {
  name: string;
  salt: string;
  hash: string;
}

export interface Session {
  /** Goes into every form. A page from another site cannot know it. */
  csrf: string;
}

export type Result = { ok: true } | { ok: false; problem: string };
export type LoginResult = { ok: true; sessionId: string } | { ok: false; problem: string };

export interface Auth {
  hasLogin(): boolean;
  /** Only the very first visitor can do this: once a login exists it is refused. */
  createLogin(name: string, password: string): Result;
  logIn(name: string, password: string): LoginResult;
  session(sessionId: string | undefined): Session | undefined;
  checkCsrf(sessionId: string | undefined, token: string | undefined): boolean;
  logOut(sessionId: string): void;
  /** Needs the old password. Every session ends, so a stolen one stops working. */
  changePassword(oldPassword: string, newPassword: string): Result;
}

export interface AuthDeps {
  file: string;
  now: () => number;
}

const hashOf = (password: string, salt: Buffer): Buffer => scryptSync(password.normalize("NFKC"), salt, 32);

function problemWith(name: string, password: string): string | undefined {
  if (name.trim().length === 0) return "Please choose a name.";
  if (password.length < MIN_PASSWORD) return `Please choose a password of at least ${MIN_PASSWORD} characters.`;
  return undefined;
}

/** The Dashboard's one login (a name and a password, as Sonarr has), with sessions kept in memory. */
export function createAuth({ file, now }: AuthDeps): Auth {
  let stored = readJson<Stored | undefined>(file, undefined);
  const sessions = new Map<string, { csrf: string; until: number }>();
  let wrong = 0;
  let lockedUntil = 0;

  const save = (name: string, password: string): void => {
    const salt = randomBytes(16);
    stored = { name, salt: salt.toString("hex"), hash: hashOf(password, salt).toString("hex") };
    writeAtomic(file, JSON.stringify(stored));
  };
  const matches = (password: string): boolean => {
    if (!stored) return false;
    const expected = Buffer.from(stored.hash, "hex");
    return timingSafeEqual(hashOf(password, Buffer.from(stored.salt, "hex")), expected);
  };

  return {
    hasLogin: () => stored !== undefined,

    createLogin(name, password) {
      if (stored) return { ok: false, problem: "A login already exists." };
      const problem = problemWith(name, password);
      if (problem) return { ok: false, problem };
      save(name.trim(), password);
      return { ok: true };
    },

    logIn(name, password) {
      if (now() < lockedUntil) return { ok: false, problem: "Too many tries. Please wait a minute and try again." };
      // The password is always checked, so a wrong name takes as long as a wrong password.
      const passwordRight = matches(password);
      const nameRight = stored !== undefined && stored.name.toLowerCase() === name.trim().toLowerCase();
      if (!stored || !passwordRight || !nameRight) {
        wrong += 1;
        if (wrong >= MAX_WRONG) {
          lockedUntil = now() + LOCK_MS;
          wrong = 0;
        }
        return { ok: false, problem: WRONG_ANSWER };
      }
      wrong = 0;
      const sessionId = randomBytes(32).toString("base64url");
      sessions.set(sessionId, { csrf: randomBytes(24).toString("base64url"), until: now() + SESSION_MS });
      return { ok: true, sessionId };
    },

    session(sessionId) {
      if (!sessionId) return undefined;
      const found = sessions.get(sessionId);
      if (!found) return undefined;
      if (now() >= found.until) {
        sessions.delete(sessionId);
        return undefined;
      }
      return { csrf: found.csrf };
    },

    checkCsrf(sessionId, token) {
      const found = sessionId ? sessions.get(sessionId) : undefined;
      if (!found || !token || token.length !== found.csrf.length) return false;
      return timingSafeEqual(Buffer.from(token), Buffer.from(found.csrf));
    },

    logOut: (sessionId) => void sessions.delete(sessionId),

    changePassword(oldPassword, newPassword) {
      if (!stored || !matches(oldPassword)) return { ok: false, problem: "The old password is not right." };
      const problem = problemWith(stored.name, newPassword);
      if (problem) return { ok: false, problem };
      save(stored.name, newPassword);
      sessions.clear();
      return { ok: true };
    },
  };
}
