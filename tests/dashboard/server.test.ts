import { mkdtempSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createAuth } from "../../src/dashboard/auth.ts";
import { createDashboard, type ClaudeConnection } from "../../src/dashboard/server.ts";

const PASSWORD = "a long enough password";
const SUBSCRIPTION_KEY = "sk-ant-oat01-abcdefghijklmnopqrstuvwxyz0123456789";
let server: Server | undefined;
afterEach(() => void server?.close());

async function start(over: { connected?: boolean; hosts?: string[] } = {}) {
  const saved: { kind: string; value: string }[] = [];
  let connected = over.connected ?? false;
  const claude: ClaudeConnection = {
    status: () => (connected ? { connected: true, kind: "subscription" } : { connected: false }),
    save: (kind, value) => {
      saved.push({ kind, value });
      connected = true;
    },
  };
  const auth = createAuth({ file: join(mkdtempSync(join(tmpdir(), "dash-")), "login.json"), now: Date.now });
  const handler = createDashboard({ auth, claude, allowedHosts: over.hosts ?? [] });
  server = createServer(handler);
  await new Promise<void>((r) => server!.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const go = (path: string, init: RequestInit & { cookie?: string } = {}) => {
    const { cookie, headers, ...rest } = init;
    return fetch(base + path, { redirect: "manual", ...rest, headers: { ...(cookie ? { cookie } : {}), ...(headers as object) } });
  };
  const form = (fields: Record<string, string>) => ({ method: "POST", body: new URLSearchParams(fields), headers: { "content-type": "application/x-www-form-urlencoded" } });
  /** Create the login and return the session cookie. */
  const signUp = async () => {
    const r = await go("/setup", form({ username: "ethan", password: PASSWORD, password2: PASSWORD }));
    return r.headers.get("set-cookie")!.split(";")[0]!;
  };
  const csrfOf = async (cookie: string, path = "/claude") => /name="csrf" value="([^"]+)"/.exec(await (await go(path, { cookie })).text())![1]!;
  return { base, go, form, signUp, csrfOf, saved };
}

describe("dashboard: first visit and login", () => {
  it("sends the first visitor to create the login, from any page", async () => {
    const { go } = await start();
    for (const path of ["/", "/claude", "/login"]) {
      const r = await go(path);
      expect([r.status, r.headers.get("location")], path).toEqual([303, "/setup"]);
    }
  });

  it("shows the create-login form with the first-run wording", async () => {
    const { go } = await start();
    const html = await (await go("/setup")).text();
    expect(html).toContain("Create your login");
    expect(html).toContain('name="password2"');
  });

  it("creates the login, logs the visitor in and moves on to connecting Claude", async () => {
    const { go, form } = await start();
    const r = await go("/setup", form({ username: "ethan", password: PASSWORD, password2: PASSWORD }));
    expect(r.status).toBe(303);
    expect(r.headers.get("location")).toBe("/claude");
    const cookie = r.headers.get("set-cookie")!;
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Strict/i);
  });

  it("explains a mistake and keeps the name, but never the password", async () => {
    const { go, form } = await start();
    const r = await go("/setup", form({ username: "ethan", password: PASSWORD, password2: "something else entirely" }));
    const html = await r.text();
    expect(r.status).toBe(400);
    expect(html).toContain("The two passwords are different");
    expect(html).toContain('value="ethan"');
    expect(html).not.toContain(PASSWORD);
  });

  it("refuses to create a second login once one exists", async () => {
    const { go, form, signUp } = await start();
    await signUp();
    const r = await go("/setup", form({ username: "evil", password: PASSWORD, password2: PASSWORD }));
    expect([r.status, r.headers.get("location")]).toEqual([303, "/login"]);
  });

  it("asks someone who is not logged in to log in", async () => {
    const { go, signUp } = await start();
    await signUp();
    const r = await go("/claude");
    expect([r.status, r.headers.get("location")]).toEqual([303, "/login"]);
  });

  it("logs in with the right password and says what is wrong otherwise", async () => {
    const { go, form, signUp } = await start();
    await signUp();
    const bad = await go("/login", form({ username: "ethan", password: "not the password" }));
    expect(bad.status).toBe(401);
    expect(await bad.text()).toContain("That name or password is not right.");
    const good = await go("/login", form({ username: "ethan", password: PASSWORD }));
    expect([good.status, good.headers.get("location")]).toEqual([303, "/"]);
    expect(good.headers.get("set-cookie")).toContain("HttpOnly");
  });

  it("logs out, and the old cookie stops working", async () => {
    const { go, form, signUp, csrfOf } = await start();
    const cookie = await signUp();
    const csrf = await csrfOf(cookie);
    await go("/logout", { ...form({ csrf }), cookie });
    expect((await go("/claude", { cookie })).headers.get("location")).toBe("/login");
  });
});

describe("dashboard: connecting Claude", () => {
  it("shows that Claude is not connected, with the steps", async () => {
    const { go, signUp } = await start();
    const html = await (await go("/claude", { cookie: await signUp() })).text();
    expect(html).toContain("Not connected");
    expect(html).toContain("claude setup-token");
  });

  it("saves a subscription key and then shows Claude as connected, without the key", async () => {
    const { go, form, signUp, csrfOf, saved } = await start();
    const cookie = await signUp();
    const r = await go("/claude", { ...form({ csrf: await csrfOf(cookie), kind: "subscription", key: SUBSCRIPTION_KEY }), cookie });
    expect([r.status, r.headers.get("location")]).toEqual([303, "/claude"]);
    expect(saved).toEqual([{ kind: "subscription", value: SUBSCRIPTION_KEY }]);
    const html = await (await go("/claude", { cookie })).text();
    expect(html).toContain("Connected");
    expect(html).not.toContain(SUBSCRIPTION_KEY);
  });

  it("refuses a key of the wrong shape, says how it should start, and never shows it again", async () => {
    const { go, form, signUp, csrfOf, saved } = await start();
    const cookie = await signUp();
    const r = await go("/claude", { ...form({ csrf: await csrfOf(cookie), kind: "subscription", key: "sk-ant-api03-this-is-the-other-kind-of-key" }), cookie });
    const html = await r.text();
    expect(r.status).toBe(400);
    expect(html).toContain("sk-ant-oat01-");
    expect(html).not.toContain("this-is-the-other-kind");
    expect(saved).toEqual([]);
  });

  it("takes a pay-per-use key from the separate field", async () => {
    const { go, form, signUp, csrfOf, saved } = await start();
    const cookie = await signUp();
    const key = "sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789";
    await go("/claude", { ...form({ csrf: await csrfOf(cookie), kind: "api", key }), cookie });
    expect(saved).toEqual([{ kind: "api", value: key }]);
  });

  it("refuses a form without the right form token", async () => {
    const { go, form, signUp, saved } = await start();
    const cookie = await signUp();
    const r = await go("/claude", { ...form({ csrf: "forged", kind: "subscription", key: SUBSCRIPTION_KEY }), cookie });
    expect(r.status).toBe(403);
    expect(saved).toEqual([]);
  });
});

describe("dashboard: safety of the page itself", () => {
  it("sends strict headers on every page", async () => {
    const { go } = await start();
    const r = await go("/setup");
    const csp = r.headers.get("content-security-policy")!;
    for (const part of ["default-src 'none'", "script-src 'none'", "frame-ancestors 'none'", "form-action 'self'", "base-uri 'none'"]) expect(csp).toContain(part);
    expect(r.headers.get("x-content-type-options")).toBe("nosniff");
    expect(r.headers.get("cache-control")).toBe("no-store");
    expect(r.headers.get("referrer-policy")).toBe("no-referrer");
  });

  it("refuses a page asked for under a name that is not the Dashboard's (DNS rebinding)", async () => {
    const { base } = await start();
    const { request } = await import("node:http");
    const status = await new Promise<number>((resolve) => {
      const req = request(base + "/setup", { headers: { host: "evil.example" } }, (res) => resolve(res.statusCode ?? 0));
      req.end();
    });
    expect(status).toBe(421);
  });

  it("accepts a name the owner listed, for example the Tailscale name", async () => {
    const { base } = await start({ hosts: ["nas.tail1234.ts.net"] });
    const { request } = await import("node:http");
    const status = await new Promise<number>((resolve) => {
      const req = request(base + "/setup", { headers: { host: "nas.tail1234.ts.net" } }, (res) => resolve(res.statusCode ?? 0));
      req.end();
    });
    expect(status).toBe(200);
  });

  it("refuses a form sent from another site", async () => {
    const { go, form } = await start();
    const r = await go("/setup", { ...form({ username: "x", password: PASSWORD, password2: PASSWORD }), headers: { origin: "https://evil.example", "content-type": "application/x-www-form-urlencoded" } });
    expect(r.status).toBe(403);
  });

  it("refuses a form whose origin is \"null\", as sent by a sandboxed page", async () => {
    const { go, form } = await start();
    const r = await go("/setup", { ...form({ username: "x", password: PASSWORD, password2: PASSWORD }), headers: { origin: "null", "content-type": "application/x-www-form-urlencoded" } });
    expect(r.status).toBe(403);
  });

  it("refuses huge forms", async () => {
    const { go, form } = await start();
    const r = await go("/setup", form({ username: "x".repeat(100_000), password: PASSWORD, password2: PASSWORD }));
    expect(r.status).toBe(413);
  });

  it("does not change anything on a GET, and answers unknown paths and methods plainly", async () => {
    const { go, signUp } = await start();
    const cookie = await signUp();
    expect((await go("/logout", { cookie })).status).toBe(405);
    expect((await go("/nothing-here", { cookie })).status).toBe(404);
    expect((await go("/claude", { method: "DELETE", cookie })).status).toBe(405);
  });

  it("shows text that came from outside only as plain text", async () => {
    const { go, form } = await start();
    const r = await go("/setup", form({ username: '"><script>alert(1)</script>', password: PASSWORD, password2: "different password!" }));
    const html = await r.text();
    expect(html).not.toContain("<script>alert");
    expect(html).toContain("&lt;script&gt;");
  });

  it("serves the style sheet", async () => {
    const { go } = await start();
    const r = await go("/style.css");
    expect([r.status, r.headers.get("content-type")]).toEqual([200, expect.stringContaining("text/css")]);
  });
});
