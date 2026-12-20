import { chmodSync, existsSync, mkdtempSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createAuth } from "../../src/dashboard/auth.ts";

const fresh = () => {
  let time = 1_000_000;
  const file = join(mkdtempSync(join(tmpdir(), "auth-")), "login.json");
  const make = () => createAuth({ file, now: () => time });
  return { file, make, auth: make(), advance: (ms: number) => void (time += ms) };
};
const GOOD = "a long enough password";

/** Logs in and returns the ids, failing the test when it does not work. */
async function logIn(auth: ReturnType<typeof createAuth>, name = "ethan", password = GOOD, deviceId?: string) {
  const result = await auth.logIn(name, password, deviceId);
  if (!result.ok) throw new Error(result.problem);
  return result;
}

describe("resetting the login while running", () => {
  it("offers to create a new login at once and ends every session", async () => {
    const { auth, file } = fresh();
    const made = await auth.createLogin("ethan", GOOD);
    if (!made.ok) throw new Error("create failed");
    renameSync(file, `${file}.old`);
    expect(auth.session(made.sessionId)).toBeUndefined();
    expect(auth.hasLogin()).toBe(false);
    expect((await auth.createLogin("new name", GOOD)).ok).toBe(true);
  });
});

describe("a reset while a login is being checked", () => {
  it("is not undone by a login or password change already in flight", async () => {
    for (const attempt of ["logIn", "changePassword"] as const) {
      const { auth, file } = fresh();
      await auth.createLogin("ethan", GOOD);
      const pending = attempt === "logIn" ? auth.logIn("ethan", GOOD) : auth.changePassword(GOOD, "a brand new password");
      renameSync(file, `${file}.old`);
      expect((await pending).ok, attempt).toBe(false);
      expect(existsSync(file), attempt).toBe(false);
    }
  });
});

describe("staying logged in", () => {
  it("ends after half a day when the device was not to be remembered, and after a week when it was", async () => {
    const { auth, advance } = fresh();
    await auth.createLogin("ethan", GOOD);
    const short = await auth.logIn("ethan", GOOD, undefined, false);
    advance(3_000);
    const long = await auth.logIn("ethan", GOOD, undefined, true);
    if (!short.ok || !long.ok) throw new Error("login failed");
    expect(short.deviceId).toBeUndefined();
    advance(13 * 3_600_000);
    expect(auth.session(short.sessionId)).toBeUndefined();
    expect(auth.session(long.sessionId)).toBeDefined();
    advance(7 * 86_400_000);
    expect(auth.session(long.sessionId)).toBeUndefined();
  });
});

describe("changing the password", () => {
  it("locks the form for a minute after five wrong old passwords, even for the right one", async () => {
    const { auth, advance } = fresh();
    await auth.createLogin("ethan", GOOD);
    for (let i = 0; i < 5; i++) expect((await auth.changePassword("not the password", "a brand new password")).ok).toBe(false);
    const locked = await auth.changePassword(GOOD, "a brand new password");
    expect(locked).toMatchObject({ ok: false, problem: expect.stringContaining("Too many tries") });
    advance(61_000);
    expect((await auth.changePassword(GOOD, "a brand new password")).ok).toBe(true);
  });

  it("forgets every known device, so a stolen device cookie does not keep its lane", async () => {
    const { auth, file } = fresh();
    await auth.createLogin("ethan", GOOD);
    await auth.changePassword(GOOD, "a brand new password");
    expect(JSON.parse(readFileSync(file, "utf8")).devices).toEqual([]);
  });
});

describe("dashboard login", () => {
  it("starts with no login, so the first visitor can create one", () => {
    expect(fresh().auth.hasLogin()).toBe(false);
  });

  it("creates a login once, and refuses a second one", async () => {
    const { auth } = fresh();
    expect((await auth.createLogin("ethan", GOOD)).ok).toBe(true);
    expect(auth.hasLogin()).toBe(true);
    expect((await auth.createLogin("someone", "another long password")).ok).toBe(false);
  });

  it("two first visitors at the same moment cannot both create a login", async () => {
    const { auth } = fresh();
    const [a, b] = await Promise.all([auth.createLogin("first", GOOD), auth.createLogin("second", "another long password")]);
    expect([a.ok, b.ok].filter(Boolean)).toHaveLength(1);
  });

  it("says how long the password is and what is needed, and asks for a name", async () => {
    const { auth } = fresh();
    expect(await auth.createLogin("ethan", "short")).toEqual({ ok: false, problem: "This password has 5 characters. Use at least 12.", field: "password" });
    expect(await auth.createLogin("  ", GOOD)).toEqual({ ok: false, problem: expect.stringContaining("name"), field: "username" });
    expect(auth.hasLogin()).toBe(false);
  });

  it("never stores the password, and the file is private", async () => {
    const { auth, file } = fresh();
    await auth.createLogin("ethan", GOOD);
    expect(readFileSync(file, "utf8")).not.toContain(GOOD);
    expect(statSync(file).mode & 0o077).toBe(0);
  });

  it("keeps the login after a restart", async () => {
    const { auth, make } = fresh();
    await auth.createLogin("ethan", GOOD);
    expect(make().hasLogin()).toBe(true);
    expect((await make().logIn("ethan", GOOD)).ok).toBe(true);
  });

  it("refuses to start when the login file is damaged, instead of letting a stranger create a new login", () => {
    const { file, make } = fresh();
    writeFileSync(file, "{ this is not json");
    expect(make).toThrow(/damaged/);
  });

  it("logs in with the right name and password, and the session works", async () => {
    const { auth } = fresh();
    await auth.createLogin("Ethan", GOOD);
    const { sessionId } = await logIn(auth, "ethan"); // the name is not case sensitive
    expect(auth.session(sessionId)).toBeDefined();
    expect(auth.session("nonsense")).toBeUndefined();
    expect(auth.session(undefined)).toBeUndefined();
  });

  it("gives the same answer for a wrong name and a wrong password", async () => {
    const { auth, advance } = fresh();
    await auth.createLogin("ethan", GOOD);
    const wrongPassword = await auth.logIn("ethan", "wrong password!");
    advance(5_000);
    expect(await auth.logIn("nobody", GOOD)).toEqual(wrongPassword);
  });

  it("ends a session when logging out and when it gets old", async () => {
    const { auth, advance } = fresh();
    await auth.createLogin("ethan", GOOD);
    const a = await logIn(auth);
    const b = await logIn(auth);
    auth.logOut(a.sessionId);
    expect(auth.session(a.sessionId)).toBeUndefined();
    expect(auth.session(b.sessionId)).toBeDefined();
    advance(1000 * 60 * 60 * 24 * 8);
    expect(auth.session(b.sessionId)).toBeUndefined();
  });

  it("gives each session its own form token, which only that session passes", async () => {
    const { auth } = fresh();
    await auth.createLogin("ethan", GOOD);
    const a = await logIn(auth);
    const b = await logIn(auth);
    const sa = auth.session(a.sessionId)!;
    const sb = auth.session(b.sessionId)!;
    expect(sa.csrf).not.toBe(sb.csrf);
    expect(auth.checkCsrf(a.sessionId, sa.csrf)).toBe(true);
    expect(auth.checkCsrf(a.sessionId, sb.csrf)).toBe(false);
    expect(auth.checkCsrf(a.sessionId, undefined)).toBe(false);
  });

  it("changes the password only with the old one, and ends the other sessions", async () => {
    const { auth } = fresh();
    await auth.createLogin("ethan", GOOD);
    const s = await logIn(auth);
    expect((await auth.changePassword("wrong password!", "a brand new password")).ok).toBe(false);
    expect((await auth.changePassword(GOOD, "a brand new password")).ok).toBe(true);
    expect(auth.session(s.sessionId)).toBeUndefined();
    expect((await auth.logIn("ethan", GOOD)).ok).toBe(false);
  });
});

describe("guessing the password", () => {
  it("a device the Dashboard knows is locked for a minute after five wrong tries, even for the right password", async () => {
    const { auth, advance } = fresh();
    await auth.createLogin("ethan", GOOD);
    const { deviceId } = await logIn(auth);
    for (let i = 0; i < 5; i++) expect((await auth.logIn("ethan", "wrong password!", deviceId)).ok).toBe(false);
    expect(await auth.logIn("ethan", GOOD, deviceId)).toEqual({ ok: false, problem: expect.stringContaining("wait a minute") });
    advance(61_000);
    expect((await auth.logIn("ethan", GOOD, deviceId)).ok).toBe(true);
  });

  it("a stranger cannot lock the owner out: the owner's device still logs in while a stranger keeps guessing", async () => {
    const { auth, advance } = fresh();
    await auth.createLogin("ethan", GOOD);
    const { deviceId } = await logIn(auth);
    for (let i = 0; i < 20; i++) {
      await auth.logIn("ethan", `guess number ${i} here`);
      advance(2_100);
    }
    await auth.logIn("ethan", "one more wrong guess"); // a stranger's try right before the owner's
    expect((await auth.logIn("ethan", GOOD, deviceId)).ok).toBe(true);
  });

  it("strangers get one try every two seconds, wrong or right", async () => {
    const { auth, advance } = fresh();
    await auth.createLogin("ethan", GOOD);
    expect((await auth.logIn("ethan", "wrong password!")).ok).toBe(false);
    expect(await auth.logIn("ethan", GOOD)).toEqual({ ok: false, problem: expect.stringContaining("wait a moment") });
    advance(2_100);
    expect((await auth.logIn("ethan", GOOD)).ok).toBe(true);
  });

  it("does not accept a device cookie it never issued, as if the device were known", async () => {
    const { auth } = fresh();
    await auth.createLogin("ethan", GOOD);
    await auth.logIn("ethan", "wrong password!", "made-up-device");
    expect(await auth.logIn("ethan", GOOD, "made-up-device")).toEqual({ ok: false, problem: expect.stringContaining("wait a moment") });
  });

  it("remembers the owner's devices after a restart", async () => {
    const { auth, make } = fresh();
    await auth.createLogin("ethan", GOOD);
    const { deviceId } = await logIn(auth);
    const again = make();
    for (let i = 0; i < 5; i++) await again.logIn("ethan", "wrong password!", deviceId);
    expect(await again.logIn("ethan", GOOD, deviceId)).toEqual({ ok: false, problem: expect.stringContaining("wait a minute") });
  });
});

describe("staying logged in across a restart", () => {
  const sessionsFile = (file: string) => join(file, "..", "sessions.json");
  const loggedIn = async (stay = true) => {
    const kit = fresh();
    const made = await kit.auth.createLogin("ethan", GOOD);
    if (!made.ok) throw new Error("create failed");
    if (stay) return { ...kit, sessionId: made.sessionId };
    const result = await kit.auth.logIn("ethan", GOOD, made.deviceId, false);
    if (!result.ok) throw new Error(result.problem);
    kit.auth.logOut(made.sessionId);
    return { ...kit, sessionId: result.sessionId };
  };

  it("keeps a remembered session, and the forms already open still work", async () => {
    const { auth, make, sessionId } = await loggedIn();
    const csrf = auth.session(sessionId)!.csrf;
    const after = make();
    expect(after.session(sessionId)).toEqual({ csrf });
    expect(after.checkCsrf(sessionId, csrf)).toBe(true);
  });

  it("does not keep one that was not to be remembered", async () => {
    const { make, sessionId } = await loggedIn(false);
    expect(make().session(sessionId)).toBeUndefined();
  });

  it("writes nothing to disk that could be used to log in", async () => {
    const { auth, file, sessionId } = await loggedIn();
    const saved = readFileSync(sessionsFile(file), "utf8");
    expect(saved).not.toContain(sessionId);
    expect(saved).not.toContain(auth.session(sessionId)!.csrf);
    expect(statSync(sessionsFile(file)).mode & 0o777).toBe(0o600);
  });

  it("still ends after seven days", async () => {
    const { make, sessionId, advance } = await loggedIn();
    advance(7 * 24 * 60 * 60 * 1000);
    expect(make().session(sessionId)).toBeUndefined();
  });

  it("stays ended after logging out", async () => {
    const { auth, make, sessionId } = await loggedIn();
    auth.logOut(sessionId);
    expect(make().session(sessionId)).toBeUndefined();
  });

  it("stays ended after a password change", async () => {
    const { auth, make, sessionId } = await loggedIn();
    await auth.changePassword(GOOD, "a brand new password");
    expect(make().session(sessionId)).toBeUndefined();
  });

  it("does not come back after the login was reset, also not under a new login", async () => {
    const { make, file, sessionId } = await loggedIn();
    renameSync(file, `${file}.old`); // reset while the program was stopped
    const after = make();
    expect(after.session(sessionId)).toBeUndefined();
    await after.createLogin("someone", GOOD);
    expect(make().session(sessionId)).toBeUndefined();
  });

  it("logs out, and still starts, when the saved sessions are damaged", async () => {
    const { make, file, sessionId } = await loggedIn();
    writeFileSync(sessionsFile(file), "{ not json");
    expect(make().session(sessionId)).toBeUndefined();
  });

  it("forgets them for good after a reset, even if the old login file is put back", async () => {
    const { make, file, sessionId } = await loggedIn();
    renameSync(file, `${file}.old`);
    make(); // a start without a login
    renameSync(`${file}.old`, file);
    expect(make().session(sessionId)).toBeUndefined();
  });

  it("says so when a logout cannot be saved, rather than letting the session come back later", async () => {
    const { auth, file, sessionId } = await loggedIn();
    const folder = join(file, "..");
    chmodSync(folder, 0o500);
    try {
      expect(() => auth.logOut(sessionId)).toThrow();
      expect(auth.session(sessionId)).toBeDefined(); // still logged in, so it can be tried again
    } finally {
      chmodSync(folder, 0o700);
    }
  });
});
