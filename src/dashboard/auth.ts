import { randomBytes, scrypt, timingSafeEqual, type ScryptOptions } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { writeAtomic } from "../storage/atomic-file.ts";

const MIN_PASSWORD = 12;
const SESSION_MS = 7 * 24 * 60 * 60 * 1000;
/** For a device that was not to be remembered: the browser drops the cookie when it closes, and this ends it if it never does. */
const SHORT_SESSION_MS = 12 * 60 * 60 * 1000;
const MAX_WRONG = 5;
const LOCK_MS = 60_000;
/** Logins from a device the Dashboard has not seen before share one slow lane: one try every two seconds. */
const STRANGER_GAP_MS = 2_000;
const MAX_DEVICES = 20;
const WRONG_ANSWER = "That name or password is not right.";
const SCRYPT = { N: 2 ** 16, r: 8, p: 1 };

interface Stored {
  name: string;
  salt: string;
  hash: string;
  /** Devices that logged in before. A guess from one of them is counted on its own, so a stranger cannot lock the owner out. */
  devices: string[];
}

export interface Session {
  /** Goes into every form. A page from another site cannot know it. */
  csrf: string;
}

export type Result = { ok: true } | { ok: false; problem: string };
export type CreateResult = { ok: true; sessionId: string; deviceId?: string } | { ok: false; problem: string; field: "username" | "password" | "none" };
export type LoginResult = { ok: true; sessionId: string; deviceId?: string } | { ok: false; problem: string };

export interface Auth {
  hasLogin(): boolean;
  /** Only the very first visitor can do this: once a login exists it is refused. */
  createLogin(name: string, password: string): Promise<CreateResult>;
  /** `deviceId` is the cookie of a device that logged in before, if the browser sent one. `stay` is the "Stay logged in" choice. */
  logIn(name: string, password: string, deviceId?: string, stay?: boolean): Promise<LoginResult>;
  session(sessionId: string | undefined): Session | undefined;
  checkCsrf(sessionId: string | undefined, token: string | undefined): boolean;
  logOut(sessionId: string): void;
  /** Needs the old password. Every session ends, so a stolen one stops working. */
  changePassword(oldPassword: string, newPassword: string): Promise<Result>;
}

export interface AuthDeps {
  file: string;
  now: () => number;
}

/** The counter of wrong old passwords on the change-password form. */
const CHANGE_KEY = "change-password";

const derive = (password: string, salt: Buffer): Promise<Buffer> =>
  new Promise((resolve, reject) => {
    const options: ScryptOptions = { ...SCRYPT, maxmem: 256 * 1024 * 1024 };
    scrypt(password.normalize("NFKC"), salt, 32, options, (error, key) => (error ? reject(error) : resolve(key)));
  });

function problemWith(name: string, password: string): { problem: string; field: "username" | "password" } | undefined {
  if (name.trim().length === 0) return { problem: "Please choose a name.", field: "username" };
  if (password.length < MIN_PASSWORD) return { problem: `This password has ${password.length} characters. Use at least ${MIN_PASSWORD}.`, field: "password" };
  return undefined;
}

function isGone(file: string): boolean {
  try {
    statSync(file);
    return false;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ENOENT";
  }
}

/** A missing file means no login yet. A file that cannot be read is an error: starting over would let a stranger create the login. */
function load(file: string): Stored | undefined {
  if (!existsSync(file)) return undefined;
  try {
    const value = JSON.parse(readFileSync(file, "utf8")) as Partial<Stored>;
    if (typeof value.name !== "string" || typeof value.salt !== "string" || typeof value.hash !== "string") throw new Error("missing fields");
    return { name: value.name, salt: value.salt, hash: value.hash, devices: Array.isArray(value.devices) ? value.devices.filter((d) => typeof d === "string") : [] };
  } catch {
    throw new Error(`The Dashboard login file ${file} is damaged. Run "node src/cli/reset-login.ts" to remove it and create a new login.`);
  }
}

/** The Dashboard's one login (a name and a password, as Sonarr has), with sessions kept in memory. */
export function createAuth({ file, now }: AuthDeps): Auth {
  let stored = load(file);
  const sessions = new Map<string, { csrf: string; until: number }>();
  const wrong = new Map<string, { count: number; lockedUntil: number }>();
  let nextStrangerAt = 0;
  /** Set the moment the first login starts being made, before the slow hashing, so a second visitor cannot slip in. */
  let creating = false;

  /** The reset command removes the file while the program runs: forget the login and every session then, not at the next start. */
  const noticeReset = (): void => {
    // Only a file that is really gone counts: one that cannot be looked at (wrong permissions) must not reopen "create a login".
    if (!stored || creating || !isGone(file)) return;
    stored = undefined;
    sessions.clear();
    wrong.clear();
  };
  const persist = (): void => writeAtomic(file, JSON.stringify(stored));
  /** Writes a login, unless the one it replaces was reset while the password was being hashed. */
  const save = async (name: string, password: string, devices: string[]): Promise<boolean> => {
    const had = stored !== undefined;
    const salt = randomBytes(16);
    const hash = (await derive(password, salt)).toString("hex");
    noticeReset();
    if (had && !stored) return false;
    stored = { name, salt: salt.toString("hex"), hash, devices };
    persist();
    return true;
  };
  const matches = async (password: string): Promise<boolean> => {
    if (!stored) return false;
    return timingSafeEqual(await derive(password, Buffer.from(stored.salt, "hex")), Buffer.from(stored.hash, "hex"));
  };
  /** A device that was not to be remembered gets no device id: nothing of the login is left on it. */
  const open = (stay = true): { sessionId: string; deviceId?: string } => {
    const sessionId = randomBytes(32).toString("base64url");
    sessions.set(sessionId, { csrf: randomBytes(24).toString("base64url"), until: now() + (stay ? SESSION_MS : SHORT_SESSION_MS) });
    if (!stay) return { sessionId };
    const deviceId = randomBytes(24).toString("base64url");
    stored!.devices = [...stored!.devices, deviceId].slice(-MAX_DEVICES);
    persist();
    return { sessionId, deviceId };
  };

  return {
    hasLogin: () => (noticeReset(), stored !== undefined),

    async createLogin(name, password) {
      noticeReset();
      if (stored || creating) return { ok: false, problem: "A login already exists.", field: "none" };
      const invalid = problemWith(name, password);
      if (invalid) return { ok: false, ...invalid };
      creating = true;
      try {
        await save(name.trim(), password, []);
      } finally {
        creating = false;
      }
      return { ok: true, ...open() };
    },

    async logIn(name, password, deviceId, stay) {
      noticeReset();
      const known = deviceId !== undefined && stored?.devices.includes(deviceId) === true;
      const key = known ? deviceId : "stranger";
      if (known) {
        if (now() < (wrong.get(key)?.lockedUntil ?? 0)) return { ok: false, problem: "Too many tries. Please wait a minute and try again." };
      } else {
        // Strangers are slowed down, not locked: otherwise anyone who can reach the page could keep the owner out.
        if (now() < nextStrangerAt) return { ok: false, problem: "Please wait a moment and try again." };
        nextStrangerAt = now() + STRANGER_GAP_MS;
      }
      // The password is always checked, so a wrong name takes as long as a wrong password.
      const passwordRight = await matches(password);
      noticeReset(); // the login may have been reset while the password was being checked
      const nameRight = stored !== undefined && stored.name.toLowerCase() === name.trim().toLowerCase();
      if (!stored || !passwordRight || !nameRight) {
        if (known) {
          const entry = wrong.get(key) ?? { count: 0, lockedUntil: 0 };
          entry.count += 1;
          if (entry.count >= MAX_WRONG) Object.assign(entry, { count: 0, lockedUntil: now() + LOCK_MS });
          wrong.set(key, entry);
        }
        return { ok: false, problem: WRONG_ANSWER };
      }
      wrong.delete(key);
      nextStrangerAt = 0;
      return { ok: true, ...open(stay) };
    },

    session(sessionId) {
      noticeReset();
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

    async changePassword(oldPassword, newPassword) {
      // Five wrong old passwords lock this form for a minute, like the login does, so a stolen session cannot guess the password here.
      if (now() < (wrong.get(CHANGE_KEY)?.lockedUntil ?? 0)) return { ok: false, problem: "Too many tries. Please wait a minute and try again." };
      if (!stored || !(await matches(oldPassword))) {
        const entry = wrong.get(CHANGE_KEY) ?? { count: 0, lockedUntil: 0 };
        entry.count += 1;
        if (entry.count >= MAX_WRONG) Object.assign(entry, { count: 0, lockedUntil: now() + LOCK_MS });
        wrong.set(CHANGE_KEY, entry);
        return { ok: false, problem: "The old password is not right." };
      }
      wrong.delete(CHANGE_KEY);
      const invalid = problemWith(stored.name, newPassword);
      if (invalid) return { ok: false, problem: invalid.problem };
      if (!(await save(stored.name, newPassword, []))) return { ok: false, problem: "The login was reset. Create a new one." }; // known devices start again: a stolen device cookie must not outlive the old password
      sessions.clear();
      return { ok: true };
    },
  };
}
