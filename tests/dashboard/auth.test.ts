import { mkdtempSync, readFileSync, statSync } from "node:fs";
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

describe("dashboard login", () => {
  it("starts with no login, so the first visitor can create one", () => {
    expect(fresh().auth.hasLogin()).toBe(false);
  });

  it("creates a login once, and refuses a second one", () => {
    const { auth } = fresh();
    expect(auth.createLogin("ethan", GOOD).ok).toBe(true);
    expect(auth.hasLogin()).toBe(true);
    expect(auth.createLogin("someone", "another long password").ok).toBe(false);
  });

  it("asks for a longer password and a name, and says why", () => {
    const { auth } = fresh();
    expect(auth.createLogin("ethan", "short")).toEqual({ ok: false, problem: expect.stringContaining("12") });
    expect(auth.createLogin("  ", GOOD)).toEqual({ ok: false, problem: expect.stringContaining("name") });
    expect(auth.hasLogin()).toBe(false);
  });

  it("never stores the password, and the file is private", () => {
    const { auth, file } = fresh();
    auth.createLogin("ethan", GOOD);
    expect(readFileSync(file, "utf8")).not.toContain(GOOD);
    expect(statSync(file).mode & 0o077).toBe(0);
  });

  it("keeps the login after a restart", () => {
    const { auth, make } = fresh();
    auth.createLogin("ethan", GOOD);
    expect(make().hasLogin()).toBe(true);
    expect(make().logIn("ethan", GOOD).ok).toBe(true);
  });

  it("logs in with the right name and password, and the session works", () => {
    const { auth } = fresh();
    auth.createLogin("Ethan", GOOD);
    const result = auth.logIn("ethan", GOOD); // the name is not case sensitive
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(auth.session(result.sessionId)).toBeDefined();
    expect(auth.session("nonsense")).toBeUndefined();
    expect(auth.session(undefined)).toBeUndefined();
  });

  it("gives the same answer for a wrong name and a wrong password", () => {
    const { auth } = fresh();
    auth.createLogin("ethan", GOOD);
    expect(auth.logIn("ethan", "wrong password!")).toEqual(auth.logIn("nobody", GOOD));
  });

  it("ends a session when logging out and when it gets old", () => {
    const { auth, advance } = fresh();
    auth.createLogin("ethan", GOOD);
    const a = auth.logIn("ethan", GOOD);
    const b = auth.logIn("ethan", GOOD);
    if (!a.ok || !b.ok) throw new Error("login failed");
    auth.logOut(a.sessionId);
    expect(auth.session(a.sessionId)).toBeUndefined();
    expect(auth.session(b.sessionId)).toBeDefined();
    advance(1000 * 60 * 60 * 24 * 8);
    expect(auth.session(b.sessionId)).toBeUndefined();
  });

  it("gives each session its own form token, which only that session passes", () => {
    const { auth } = fresh();
    auth.createLogin("ethan", GOOD);
    const a = auth.logIn("ethan", GOOD);
    const b = auth.logIn("ethan", GOOD);
    if (!a.ok || !b.ok) throw new Error("login failed");
    const sa = auth.session(a.sessionId)!;
    const sb = auth.session(b.sessionId)!;
    expect(sa.csrf).not.toBe(sb.csrf);
    expect(auth.checkCsrf(a.sessionId, sa.csrf)).toBe(true);
    expect(auth.checkCsrf(a.sessionId, sb.csrf)).toBe(false);
    expect(auth.checkCsrf(a.sessionId, undefined)).toBe(false);
  });

  it("slows down guessing: five wrong tries lock the login for a minute, even for the right password", () => {
    const { auth, advance } = fresh();
    auth.createLogin("ethan", GOOD);
    for (let i = 0; i < 5; i++) expect(auth.logIn("ethan", "wrong password!").ok).toBe(false);
    const locked = auth.logIn("ethan", GOOD);
    expect(locked).toEqual({ ok: false, problem: expect.stringContaining("wait") });
    advance(61_000);
    expect(auth.logIn("ethan", GOOD).ok).toBe(true);
  });

  it("changes the password only with the old one, and ends the other sessions", () => {
    const { auth } = fresh();
    auth.createLogin("ethan", GOOD);
    const s = auth.logIn("ethan", GOOD);
    if (!s.ok) throw new Error("login failed");
    expect(auth.changePassword("wrong password!", "a brand new password").ok).toBe(false);
    expect(auth.changePassword(GOOD, "a brand new password").ok).toBe(true);
    expect(auth.session(s.sessionId)).toBeUndefined();
    expect(auth.logIn("ethan", GOOD).ok).toBe(false);
    expect(auth.logIn("ethan", "a brand new password").ok).toBe(true);
  });
});
