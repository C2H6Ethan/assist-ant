import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createAutoBackupSwitch } from "../../src/backup/auto-backup.ts";
import { createBackupStore } from "../../src/backup/store.ts";
import { createStrictMode } from "../../src/settings/strict-mode.ts";
import { createAuth } from "../../src/dashboard/auth.ts";
import type { History, Knowledge, Overview, Waiting } from "../../src/dashboard/overview.ts";
import { createDashboard, type ClaudeConnection } from "../../src/dashboard/server.ts";

const KNOWLEDGE: Knowledge = {
  facts: [
    { key: "delivery_area", text: "Kreis 4", savedOn: "2026-12-12" },
    { key: "show_quality", text: "HD-720p, unless you say otherwise", savedOn: "2026-12-09" },
  ],
  skills: [
    { name: "adding-shows", description: "“720p” here means the HD-720p profile.", origin: "learned" },
    { name: "restart-media", description: "Restart Sonarr and Radarr together, never Plex.", origin: "authored" },
  ],
  watches: [
    { name: "Andor season 2", state: "not_met", everyMinutes: 60 },
    { name: "Slow Horses download", state: "broken", everyMinutes: 60 },
  ],
};

const NOW = Date.parse("2026-12-19T19:00:00Z");
const HISTORY: History = {
  requests: { today: 23, limit: 100, lastSevenDays: 141 },
  changes: [
    { at: Date.parse("2026-12-19T17:42:00Z"), text: "Done: delete Severance and Silo", how: "You said yes by voice" },
    { at: Date.parse("2026-12-18T20:10:00Z"), text: "Remembered: delivery area" },
    { at: Date.parse("2026-12-16T08:05:00Z"), text: "Learned a skill: adding-shows" },
  ],
};

const WAITING: Waiting = { id: "a1b2", summary: "turn on Sonarr, so I can add and remove shows", where: "voice", room: "kitchen", askedAt: NOW - 2 * 60_000, expiresAt: NOW + 9 * 60_000 };

const OVERVIEW: Overview = {
  connectors: [
    { id: "sonarr", title: "Sonarr", reads: 4, changes: 2 },
    { id: "homeassistant", title: "Home Assistant", reads: 2, changes: 2 },
  ],
  web: { configured: true, enabled: true, problems: [] },
  requestsToday: { used: 12, limit: 100 },
  knows: { facts: 34, skills: 6, watches: 2 },
  backup: { lastAt: NOW - 2 * 86_400_000 },
};

const PASSWORD = "a long enough password";
const SUBSCRIPTION_KEY = "sk-ant-oat01-abcdefghijklmnopqrstuvwxyz0123456789";
let server: Server | undefined;
afterEach(() => void server?.close());

async function start(over: { connected?: boolean; hosts?: string[]; owner?: string; overview?: Overview; knowledge?: Knowledge; history?: History; waiting?: Waiting; failing?: boolean } = {}) {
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
  const dataDir = mkdtempSync(join(tmpdir(), "dash-data-"));
  writeFileSync(join(dataDir, "facts.md"), "- delivery_area | sensitive | 2026-12-01 | Kreis 4\n");
  const backups = createBackupStore({ dataDir, now: () => NOW, timeZone: "Europe/Zurich" });
  const strict = createStrictMode(join(mkdtempSync(join(tmpdir(), "dash-set-")), "settings.json"));
  const autoBackup = createAutoBackupSwitch(join(mkdtempSync(join(tmpdir(), "dash-auto-")), "auto.json"));
  const proposals: { kind: string; params: unknown; summary: string; baseTier: number; origin: string; tainted: boolean }[] = [];
  let busy = false;
  const decisions: string[] = [];
  const actions = {
    propose: (input: { kind: string; params: Record<string, unknown>; summary: string; baseTier: 1 | 2 | 3; origin: string; tainted: boolean }) => {
      if (busy) return { ok: false as const, error: "Another action is waiting for the owner. Do not ask again." };
      proposals.push(input);
      return { ok: true as const, action: {} as never };
    },
    approveOnDashboard: async (id: string) => (decisions.push(`approve ${id}`), id === "a1b2" ? { handled: true as const, reply: "Done.", ...(over.failing ? { failed: true as const } : {}) } : { handled: false as const }),
    denyOnDashboard: async (id: string) => (decisions.push(`deny ${id}`), { handled: true as const, reply: "Cancelled." }),
  };
  const audited: unknown[] = [];
  const handler = createDashboard({ auth, claude, actions, backups, autoBackup, strict, views: { overview: () => over.overview ?? OVERVIEW, knowledge: () => over.knowledge ?? KNOWLEDGE, history: () => over.history ?? HISTORY, waiting: () => over.waiting }, now: () => NOW, timeZone: "Europe/Zurich", audit: { record: (e) => void audited.push(e) }, allowedHosts: over.hosts ?? [], ...(over.owner ? { ownerTailscaleLogin: over.owner } : {}) });
  server = createServer(handler);
  await new Promise<void>((r) => server!.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const go = (path: string, init: RequestInit & { cookie?: string } = {}) => {
    const { cookie, headers, ...rest } = init;
    return fetch(base + path, { redirect: "manual", ...rest, headers: { ...(cookie ? { cookie } : {}), ...(headers as object) } });
  };
  const form = (fields: Record<string, string>) => ({ method: "POST", body: new URLSearchParams(fields), headers: { "content-type": "application/x-www-form-urlencoded", origin: base } });
  /** Create the login and return the session cookie. */
  const signUp = async () => {
    const r = await go("/setup", form({ username: "ethan", password: PASSWORD, password2: PASSWORD }));
    return r.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
  };
  const csrfOf = async (cookie: string, path = "/claude") => /name="csrf" value="([^"]+)"/.exec(await (await go(path, { cookie })).text())![1]!;
  return { base, go, form, signUp, csrfOf, strict, autoBackup, saved, audited, decisions, backups, proposals, setBusy: (b: boolean) => void (busy = b) };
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
    const cookies = r.headers.getSetCookie();
    expect(cookies.map((c) => c.split("=")[0])).toEqual(["sid", "dev"]);
    for (const cookie of cookies) {
      expect(cookie).toMatch(/HttpOnly/i);
      expect(cookie).toMatch(/SameSite=Strict/i);
    }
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
    const cookie = await signUp(); // the browser now carries this device's cookie, so its tries are counted on their own
    const bad = await go("/login", { ...form({ username: "ethan", password: "not the password" }), cookie });
    expect(bad.status).toBe(401);
    expect(await bad.text()).toContain("That name or password is not right.");
    const good = await go("/login", { ...form({ username: "ethan", password: PASSWORD }), cookie });
    expect([good.status, good.headers.get("location")]).toEqual([303, "/"]);
    expect(good.headers.getSetCookie().join(" ")).toContain("HttpOnly");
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
    expect(html).toContain("Key saved");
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

describe("dashboard: home backup row", () => {
  const home = async (backup: Overview["backup"]) => {
    const { go, signUp } = await start({ overview: { ...OVERVIEW, backup } });
    return (await go("/", { cookie: await signUp() })).text();
  };

  it("says when the last backup was, without alarm while it is recent", async () => {
    const html = await home({ lastAt: NOW - 2 * 86_400_000 });
    expect(html).toContain("2 days ago");
    expect(html).not.toContain("Back up now");
  });

  it("raises a problem when the last backup is old or there is none", async () => {
    expect(await home({ lastAt: NOW - 12 * 86_400_000 })).toContain("12 days ago");
    expect(await home({ lastAt: NOW - 12 * 86_400_000 })).toContain("Back up now");
    expect(await home({})).toContain("No backup yet");
  });
});

describe("dashboard: home and connectors", () => {
  it("opens on Home after logging in, and Home says where Claude, connectors, web search, requests and memory stand", async () => {
    const { go, signUp } = await start({ connected: true });
    const html = await (await go("/", { cookie: await signUp() })).text();
    for (const text of ["Home", "Key saved", "2 connectors", "Sonarr", "On", "12 of 100", "34 facts, 6 skills, 2 watches"]) expect(html, text).toContain(text);
  });

  it("puts what is wrong first: Claude not connected, web search off with the reason, daily limit reached", async () => {
    const { go, signUp } = await start({ overview: { ...OVERVIEW, web: { configured: true, enabled: false, problems: ["Docker is not running."] }, requestsToday: { used: 100, limit: 100 } } });
    const html = await (await go("/", { cookie: await signUp() })).text();
    expect(html).toContain("Not connected");
    expect(html).toContain("Docker is not running.");
    expect(html).toContain("Daily limit reached");
    const rows = [...html.matchAll(/<span class="k">([^<]+)<\/span>/g)].map((m) => m[1]);
    expect(rows.slice(0, 3)).toEqual(["Claude", "Web search", "Requests today"]); // problems first, in their usual order
    expect(rows.slice(3)).toEqual(["Connectors", "Backup", "What it knows"]);
  });

  it("says when web search is not set up, without calling it a failure", async () => {
    const { go, signUp } = await start({ overview: { ...OVERVIEW, web: { configured: false, enabled: false, problems: [] } } });
    const html = await (await go("/", { cookie: await signUp() })).text();
    expect(html).toContain("Not set up");
  });

  it("lists connectors with what each may do, and says what an empty list means", async () => {
    const { go, signUp } = await start();
    const cookie = await signUp();
    const html = await (await go("/connectors", { cookie })).text();
    expect(html).toContain("Sonarr");
    expect(html).toContain("4 things it can look up");
    expect(html).toContain("2 changes that need your OK");
    const empty = await start({ overview: { ...OVERVIEW, connectors: [] } });
    expect(await (await empty.go("/connectors", { cookie: await empty.signUp() })).text()).toContain("No connectors yet");
  });

  it("shows only pages that exist in the menu", async () => {
    const { go, signUp } = await start();
    const html = await (await go("/connectors", { cookie: await signUp() })).text();
    for (const label of ["Home", "Claude", "Connectors", "Log out"]) expect(html).toContain(label);
  });

  it("shows connector names from outside as plain text only", async () => {
    const { go, signUp } = await start({ overview: { ...OVERVIEW, connectors: [{ id: "x", title: "<img src=x onerror=alert(1)>", reads: 1, changes: 0 }] } });
    const html = await (await go("/connectors", { cookie: await signUp() })).text();
    expect(html).not.toContain("<img src=x");
  });
});

describe("dashboard: what it knows", () => {
  it("shows facts with the day they were saved, skills with where they came from, and watches with their state", async () => {
    const { go, signUp } = await start();
    const html = await (await go("/what-it-knows", { cookie: await signUp() })).text();
    for (const text of ["Delivery area", "Kreis 4", "12 December", "adding-shows", "Learned by AssistAnt", "Added by you", "Andor season 2", "Checks every hour", "Stopped working"]) expect(html, text).toContain(text);
    expect(html).toContain("To change something, tell it");
  });

  it("says what an empty list means, with an example to say", async () => {
    const { go, signUp } = await start({ knowledge: { facts: [], skills: [], watches: [] } });
    const html = await (await go("/what-it-knows", { cookie: await signUp() })).text();
    expect(html).toContain("Remember that I live in Kreis 4");
    expect(html).toContain("None yet");
  });

  it("cuts long lists to the newest ten and shows all with ?all=1", async () => {
    const facts = Array.from({ length: 25 }, (_, i) => ({ key: `fact_${i}`, text: `text ${i}`, savedOn: "2026-12-01" }));
    const { go, signUp } = await start({ knowledge: { facts, skills: [], watches: [] } });
    const cookie = await signUp();
    const short = await (await go("/what-it-knows", { cookie })).text();
    expect(short).toContain("text 9");
    expect(short).not.toContain("text 10");
    expect(short).toContain("Show all 25");
    expect(await (await go("/what-it-knows?all=1", { cookie })).text()).toContain("text 24");
  });

  it("shows what the assistant saved as plain text, never as markup", async () => {
    const { go, signUp } = await start({ knowledge: { facts: [{ key: "x", text: "<script>alert(1)</script>", savedOn: "2026-12-01" }], skills: [], watches: [] } });
    const html = await (await go("/what-it-knows", { cookie: await signUp() })).text();
    expect(html).not.toContain("<script>alert");
  });
});

describe("dashboard: needs your OK", () => {
  it("shows what waits, who asked and how long is left, with the assistant's note marked as its own", async () => {
    const { go, signUp } = await start({ waiting: { ...WAITING, note: "This also lets it remove files." } });
    const html = await (await go("/needs-your-ok", { cookie: await signUp() })).text();
    for (const text of ["turn on Sonarr, so I can add and remove shows", "kitchen", "2 min ago", "cancelled in 9 min", "The assistant says, and it may be wrong: This also lets it remove files.", "Approve", "Don&#39;t do it"]) expect(html, text).toContain(text);
  });

  it("says nothing waits, and points to History", async () => {
    const { go, signUp } = await start();
    const html = await (await go("/needs-your-ok", { cookie: await signUp() })).text();
    expect(html).toContain("Nothing needs your OK");
    expect(html).toContain("/history");
  });

  it("shows how many wait next to the menu entry on every page", async () => {
    const { go, signUp } = await start({ waiting: WAITING });
    const html = await (await go("/connectors", { cookie: await signUp() })).text();
    expect(html).toContain('aria-label="1 waiting"');
  });

  it("approves by id, tells the result, and writes it to the audit log", async () => {
    const { go, form, signUp, csrfOf, decisions, audited } = await start({ waiting: WAITING });
    const cookie = await signUp();
    const csrf = await csrfOf(cookie, "/needs-your-ok");
    const r = await go("/needs-your-ok/approve", { ...form({ csrf, id: "a1b2" }), cookie });
    expect([r.status, r.headers.get("location")]).toEqual([303, "/needs-your-ok?result=approved"]);
    expect(decisions).toEqual(["approve a1b2"]);
    expect(audited.map((e) => (e as { op: string }).op)).toContain("approve_action");
    expect(await (await go("/needs-your-ok?result=approved", { cookie })).text()).toContain("Done.");
  });

  it("does not say Done when the approved action failed", async () => {
    const { go, form, signUp, csrfOf } = await start({ waiting: WAITING, failing: true });
    const cookie = await signUp();
    const r = await go("/needs-your-ok/approve", { ...form({ csrf: await csrfOf(cookie, "/needs-your-ok"), id: "a1b2" }), cookie });
    expect(r.headers.get("location")).toBe("/needs-your-ok?result=failed");
    expect(await (await go("/needs-your-ok?result=failed", { cookie })).text()).toContain("did not work");
  });

  it("ignores a result word it does not know, even one that is a property name", async () => {
    const { go, signUp } = await start();
    const cookie = await signUp();
    expect((await go("/needs-your-ok?result=constructor", { cookie })).status).toBe(200);
    expect((await go("/backup?result=constructor", { cookie })).status).toBe(200);
  });

  it("denies by id", async () => {
    const { go, form, signUp, csrfOf, decisions } = await start({ waiting: WAITING });
    const cookie = await signUp();
    const r = await go("/needs-your-ok/deny", { ...form({ csrf: await csrfOf(cookie, "/needs-your-ok"), id: "a1b2" }), cookie });
    expect(r.headers.get("location")).toBe("/needs-your-ok?result=denied");
    expect(decisions).toEqual(["deny a1b2"]);
  });

  it("says so when the action already ran out of time or was answered elsewhere", async () => {
    const { go, form, signUp, csrfOf, audited } = await start({ waiting: WAITING });
    const cookie = await signUp();
    const r = await go("/needs-your-ok/approve", { ...form({ csrf: await csrfOf(cookie, "/needs-your-ok"), id: "old-one" }), cookie });
    expect(r.headers.get("location")).toBe("/needs-your-ok?result=gone");
    expect(audited.some((e) => (e as { outcome: string }).outcome === "nothing_waiting")).toBe(true);
    expect(await (await go("/needs-your-ok?result=gone", { cookie })).text()).toContain("ran out of time");
  });

  it("does not approve without the form token", async () => {
    const { go, form, signUp, decisions } = await start({ waiting: WAITING });
    const cookie = await signUp();
    expect((await go("/needs-your-ok/approve", { ...form({ csrf: "forged", id: "a1b2" }), cookie })).status).toBe(403);
    expect(decisions).toEqual([]);
  });

  it("shows text from outside as plain text only", async () => {
    const { go, signUp } = await start({ waiting: { ...WAITING, summary: "<img src=x onerror=alert(1)>", note: "<script>x</script>" } });
    const html = await (await go("/needs-your-ok", { cookie: await signUp() })).text();
    expect(html).not.toContain("<img src=x");
    expect(html).not.toContain("<script>x");
  });
});

describe("dashboard: backup", () => {
  it("says there is no backup yet, what a backup holds and where it is saved", async () => {
    const { go, signUp, backups } = await start();
    const html = await (await go("/backup", { cookie: await signUp() })).text();
    for (const text of ["No backup yet", "What it remembers, skills, watches and history", "No passwords or keys", backups.folder]) expect(html, text).toContain(text);
  });

  it("makes a backup on Back up now, shows it with a Download link, and audits it", async () => {
    const { go, form, signUp, csrfOf, backups, audited } = await start();
    const cookie = await signUp();
    const r = await go("/backup/create", { ...form({ csrf: await csrfOf(cookie, "/backup") }), cookie });
    expect([r.status, r.headers.get("location")]).toEqual([303, "/backup?result=made"]);
    expect(backups.list()).toHaveLength(1);
    const html = await (await go("/backup?result=made", { cookie })).text();
    expect(html).toContain("Backup finished");
    expect(html).toContain("Download it");
    expect(html).toContain("assistant-2026-12-19.backup");
    expect(html).toContain("/backup/download?name=assistant-2026-12-19.backup");
    expect(audited.map((e) => (e as { op: string }).op)).toContain("create_backup");
  });

  it("downloads a listed backup as a file, and refuses any other name", async () => {
    const { go, signUp, backups, audited } = await start();
    const cookie = await signUp();
    const { name } = backups.create();
    const r = await go(`/backup/download?name=${name}`, { cookie });
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toBe("application/octet-stream");
    expect(r.headers.get("content-disposition")).toBe(`attachment; filename="${name}"`);
    expect((await r.arrayBuffer()).byteLength).toBeGreaterThan(20);
    for (const bad of ["../facts.md", "facts.md", "%2e%2e%2ffacts.md"]) expect((await go(`/backup/download?name=${bad}`, { cookie })).status, bad).toBe(404);
    expect(audited.filter((e) => (e as { outcome: string }).outcome === "refused")).toHaveLength(3);
  });

  it("a download that cannot be read does not stop the server", async () => {
    const { go, signUp, backups, base } = await start();
    const cookie = await signUp();
    const { name } = backups.create();
    rmSync(backups.pathOf(name)!);
    expect((await go(`/backup/download?name=${name}`, { cookie })).status).toBe(404);
    expect((await go("/backup", { cookie })).status).toBe(200);
    expect(base).toBeTruthy();
  });

  it("tells that a downloaded backup holds personal details", async () => {
    const { go, signUp } = await start();
    expect(await (await go("/backup", { cookie: await signUp() })).text()).toContain("personal details");
  });

  it("does not download without logging in", async () => {
    const { go, signUp, backups } = await start();
    await signUp();
    const { name } = backups.create();
    expect((await go(`/backup/download?name=${name}`)).headers.get("location")).toBe("/login");
  });

  it("does not make a backup without the form token", async () => {
    const { go, form, signUp, backups } = await start();
    const cookie = await signUp();
    expect((await go("/backup/create", { ...form({ csrf: "forged" }), cookie })).status).toBe(403);
    expect(backups.list()).toEqual([]);
  });

  it("says in plain words when it cannot make another backup", async () => {
    const { go, form, signUp, csrfOf, audited } = await start();
    const cookie = await signUp();
    const csrf = await csrfOf(cookie, "/backup");
    for (let i = 0; i < 60; i++) await go("/backup/create", { ...form({ csrf }), cookie });
    const r = await go("/backup/create", { ...form({ csrf }), cookie });
    expect(r.status).toBe(400);
    expect(await r.text()).toContain("already 60 backups");
    expect(audited.some((e) => (e as { op: string; outcome: string }).op === "create_backup" && (e as { outcome: string }).outcome === "failed")).toBe(true);
  });
});

describe("dashboard: weekly backup switch", () => {
  it("shows that backups are made every week, with Turn off", async () => {
    const { go, signUp } = await start();
    const html = await (await go("/backup", { cookie: await signUp() })).text();
    for (const text of ["Automatic backup", "Every week", "Turn off"]) expect(html, text).toContain(text);
  });

  it("turns it off and on, and audits both", async () => {
    const { go, form, signUp, csrfOf, autoBackup, audited } = await start();
    const cookie = await signUp();
    expect((await go("/backup/auto-off", { ...form({ csrf: await csrfOf(cookie, "/backup") }), cookie })).headers.get("location")).toBe("/backup");
    expect(autoBackup.isOn()).toBe(false);
    const html = await (await go("/backup", { cookie })).text();
    expect(html).toContain("Off");
    await go("/backup/auto-on", { ...form({ csrf: await csrfOf(cookie, "/backup") }), cookie });
    expect(autoBackup.isOn()).toBe(true);
    expect(audited.map((e) => (e as { op: string }).op)).toEqual(expect.arrayContaining(["auto_backup_off", "auto_backup_on"]));
  });

  it("needs the form token", async () => {
    const { go, form, signUp, autoBackup } = await start();
    const cookie = await signUp();
    expect((await go("/backup/auto-off", { ...form({ csrf: "forged" }), cookie })).status).toBe(403);
    expect(autoBackup.isOn()).toBe(true);
  });

  it("marks automatic backups in the list", async () => {
    const { go, signUp, backups } = await start();
    const cookie = await signUp();
    backups.create("auto");
    expect(await (await go("/backup", { cookie })).text()).toContain("Made automatically");
  });
});

describe("dashboard: restore", () => {
  it("asks first, in words: what goes back, what is lost, what stays", async () => {
    const { go, signUp, backups } = await start();
    const cookie = await signUp();
    const { name } = backups.create();
    const html = await (await go(`/backup/restore?name=${name}`, { cookie })).text();
    for (const text of ["Restore the backup from 19 December?", "Goes back", "Is lost", "Stays the same", "Your login, the Claude key, connectors and their keys", "back up now first"]) expect(html, text).toContain(text);
  });

  it("does not offer to restore a name that is not a listed backup", async () => {
    const { go, signUp } = await start();
    expect((await go("/backup/restore?name=../facts.md", { cookie: await signUp() })).status).toBe(404);
  });

  it("starts a Dashboard-only change that then waits on Needs your OK, and runs nothing itself", async () => {
    const { go, form, signUp, csrfOf, backups, proposals, audited } = await start();
    const cookie = await signUp();
    const { name } = backups.create();
    const r = await go("/backup/restore", { ...form({ csrf: await csrfOf(cookie, "/backup"), name }), cookie });
    expect([r.status, r.headers.get("location")]).toEqual([303, "/needs-your-ok"]);
    expect(proposals).toEqual([{ kind: "backup:restore", params: { name }, summary: expect.stringContaining("restore the backup from 19 December"), baseTier: 3, origin: "dashboard", tainted: false }]);
    expect(audited.map((e) => (e as { op: string }).op)).toContain("propose_restore");
  });

  it("says so when another change is already waiting", async () => {
    const { go, form, signUp, csrfOf, backups, setBusy } = await start();
    const cookie = await signUp();
    const { name } = backups.create();
    setBusy(true);
    const r = await go("/backup/restore", { ...form({ csrf: await csrfOf(cookie, "/backup"), name }), cookie });
    expect(r.status).toBe(409);
    expect(await r.text()).toContain("Another change is waiting");
  });

  it("does not start without the form token, or for an unlisted name", async () => {
    const { go, form, signUp, csrfOf, backups, proposals } = await start();
    const cookie = await signUp();
    const { name } = backups.create();
    expect((await go("/backup/restore", { ...form({ csrf: "forged", name }), cookie })).status).toBe(403);
    expect((await go("/backup/restore", { ...form({ csrf: await csrfOf(cookie, "/backup"), name: "../facts.md" }), cookie })).status).toBe(404);
    expect(proposals).toEqual([]);
  });

  it("each listed backup has a Restore link", async () => {
    const { go, signUp, backups } = await start();
    const cookie = await signUp();
    const { name } = backups.create();
    expect(await (await go("/backup", { cookie })).text()).toContain(`/backup/restore?name=${name}`);
  });
});

describe("dashboard: login settings", () => {
  const NEW = "another long password";

  it("shows change password and strict mode, with the state in words", async () => {
    const { go, signUp } = await start();
    const html = await (await go("/account", { cookie: await signUp() })).text();
    for (const text of ["Change password", "Strict mode", "Off", "Turn on", "Needs your OK"]) expect(html, text).toContain(text);
  });

  it("changes the password, ends every session, and audits it", async () => {
    const { go, form, signUp, csrfOf, audited } = await start();
    const cookie = await signUp();
    const csrf = await csrfOf(cookie, "/account");
    const r = await go("/account/password", { ...form({ csrf, old: PASSWORD, new: NEW, again: NEW }), cookie });
    expect([r.status, r.headers.get("location")]).toEqual([303, "/login"]);
    expect((await go("/", { cookie })).headers.get("location")).toBe("/login");
    expect((await go("/login", form({ username: "ethan", password: NEW }))).status).toBe(303);
    expect(audited.map((e) => (e as { op: string }).op)).toContain("change_password");
    expect(JSON.stringify(audited)).not.toContain(NEW);
  });

  it.each([
    ["the old password is wrong", { old: "not the password", new: NEW, again: NEW }, "The old password is not right"],
    ["the two new ones differ", { old: PASSWORD, new: NEW, again: NEW + "x" }, "do not match"],
    ["the new one is too short", { old: PASSWORD, new: "short", again: "short" }, "Use at least 12"],
  ])("keeps the password when %s", async (_why, fields, message) => {
    const { go, form, signUp, csrfOf } = await start();
    const cookie = await signUp();
    const r = await go("/account/password", { ...form({ csrf: await csrfOf(cookie, "/account"), ...fields }), cookie });
    expect(r.status).toBe(400);
    expect(await r.text()).toContain(message);
    expect((await go("/", { cookie })).status).toBe(200);
  });

  it("does not change the password without the form token", async () => {
    const { go, form, signUp } = await start();
    const cookie = await signUp();
    expect((await go("/account/password", { ...form({ csrf: "forged", old: PASSWORD, new: NEW, again: NEW }), cookie })).status).toBe(403);
  });

  it("turns strict mode on at once, and the page then offers Turn off", async () => {
    const { go, form, signUp, csrfOf, strict, audited } = await start();
    const cookie = await signUp();
    const r = await go("/account/strict-on", { ...form({ csrf: await csrfOf(cookie, "/account") }), cookie });
    expect(r.headers.get("location")).toBe("/account");
    expect(strict.isOn()).toBe(true);
    expect(audited.map((e) => (e as { op: string }).op)).toContain("strict_mode_on");
    const html = await (await go("/account", { cookie })).text();
    expect(html).toContain("Turn off");
    expect(html).not.toContain("Turn on");
  });

  it("turning strict mode off is a change that must be approved first", async () => {
    const { go, form, signUp, csrfOf, strict, proposals } = await start();
    const cookie = await signUp();
    strict.set(true);
    const r = await go("/account/strict-off", { ...form({ csrf: await csrfOf(cookie, "/account") }), cookie });
    expect(r.headers.get("location")).toBe("/needs-your-ok");
    expect(strict.isOn()).toBe(true);
    expect(proposals).toEqual([{ kind: "settings:strict_off", params: {}, summary: expect.stringContaining("turn off strict mode"), baseTier: 3, origin: "dashboard", tainted: false }]);
  });

  it("says so when another change is already waiting", async () => {
    const { go, form, signUp, csrfOf, strict, setBusy } = await start();
    const cookie = await signUp();
    strict.set(true);
    setBusy(true);
    const r = await go("/account/strict-off", { ...form({ csrf: await csrfOf(cookie, "/account") }), cookie });
    expect(r.status).toBe(409);
    expect(await r.text()).toContain("Another change is waiting");
  });
});

describe("dashboard: history", () => {
  it("shows requests today and in the last seven days, and the changes with plain day labels", async () => {
    const { go, signUp } = await start();
    const html = await (await go("/history", { cookie: await signUp() })).text();
    for (const text of ["23 of 100", "141 requests", "Today 18:42", "Done: delete Severance and Silo", "You said yes by voice", "Yesterday 21:10", "Remembered: delivery area", "16 Dec, 09:05", "Learned a skill: adding-shows"]) expect(html, text).toContain(text);
  });

  it("says when nothing changed yet", async () => {
    const { go, signUp } = await start({ history: { ...HISTORY, changes: [] } });
    expect(await (await go("/history", { cookie: await signUp() })).text()).toContain("Nothing yet. When AssistAnt changes something for you, it shows up here.");
  });

  it("shows text from outside as plain text only", async () => {
    const { go, signUp } = await start({ history: { ...HISTORY, changes: [{ at: NOW, text: "<b onmouseover=x>bold</b>" }] } });
    expect(await (await go("/history", { cookie: await signUp() })).text()).not.toContain("<b onmouseover");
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

  it("refuses a form sent from another site, from another port of this host, and one that says nothing about where it came from", async () => {
    const { go, base } = await start();
    const body = new URLSearchParams({ username: "x", password: PASSWORD, password2: PASSWORD });
    const type = { "content-type": "application/x-www-form-urlencoded" };
    const port = new URL(base).port;
    for (const headers of [{ origin: "https://evil.example" }, { origin: `http://localhost:${Number(port) + 1}` }, { "sec-fetch-site": "same-site" }, { "sec-fetch-site": "cross-site" }, {}]) {
      expect((await go("/setup", { method: "POST", body, headers: { ...type, ...headers } })).status, JSON.stringify(headers)).toBe(403);
    }
  });

  it("accepts a form from a browser that says it is the same origin, without an Origin header", async () => {
    const { go } = await start();
    const r = await go("/setup", { method: "POST", body: new URLSearchParams({ username: "x", password: PASSWORD, password2: PASSWORD }), headers: { "content-type": "application/x-www-form-urlencoded", "sec-fetch-site": "same-origin" } });
    expect(r.status).toBe(303);
  });

  it("refuses a form that is not an ordinary form (for example JSON)", async () => {
    const { go, base } = await start();
    const r = await go("/setup", { method: "POST", body: "{}", headers: { "content-type": "application/json", origin: base } });
    expect(r.status).toBe(415);
  });

  it("over HTTPS (as behind Tailscale Serve) the cookies are Secure and carry the __Host- prefix, and work", async () => {
    const { go, form } = await start();
    const r = await go("/setup", { ...form({ username: "ethan", password: PASSWORD, password2: PASSWORD }), headers: { ...(form({}).headers), "x-forwarded-proto": "https" } });
    const cookies = r.headers.getSetCookie();
    expect(cookies.map((c) => c.split("=")[0])).toEqual(["__Host-sid", "__Host-dev"]);
    for (const c of cookies) expect(c).toContain("Secure");
    const cookie = cookies.map((c) => c.split(";")[0]).join("; ");
    expect((await go("/claude", { cookie })).status).toBe(200);
  });

  it("when Tailscale names someone else, refuses; the owner and a visit from this computer itself are fine", async () => {
    const { go } = await start({ owner: "ethan@example.com" });
    expect((await go("/setup", { headers: { "tailscale-user-login": "guest@example.com" } })).status).toBe(403);
    expect((await go("/setup", { headers: { "tailscale-user-login": "Ethan@Example.com" } })).status).toBe(200);
    expect((await go("/setup")).status).toBe(200);
  });

  it("writes login, key changes and log out to the audit log, and never the key or password", async () => {
    const { go, form, signUp, csrfOf, audited } = await start();
    const cookie = await signUp();
    await go("/claude", { ...form({ csrf: await csrfOf(cookie), kind: "subscription", key: SUBSCRIPTION_KEY }), cookie });
    await go("/login", form({ username: "ethan", password: "not the password" }));
    expect(audited.map((e) => (e as { op: string }).op)).toEqual(["create_login", "save_claude_key", "log_in"]);
    expect(JSON.stringify(audited)).not.toContain(SUBSCRIPTION_KEY);
    expect(JSON.stringify(audited)).not.toContain(PASSWORD);
  });

  it("refuses a key with odd characters or an absurd length", async () => {
    const { go, form, signUp, csrfOf, saved } = await start();
    const cookie = await signUp();
    const csrf = await csrfOf(cookie);
    for (const key of [`${SUBSCRIPTION_KEY}\nINJECT`, `${SUBSCRIPTION_KEY}"><x`, SUBSCRIPTION_KEY + "a".repeat(600)]) {
      expect((await go("/claude", { ...form({ csrf, kind: "subscription", key }), cookie })).status).toBe(400);
    }
    expect(saved).toEqual([]);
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
