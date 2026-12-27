import { createConnectorNotes } from "../../src/connectors/notes.ts";
import { createDrafts } from "../../src/connectors/drafts.ts";
import { createTalk } from "../../src/dashboard/talk.ts";
import type { SpeechToText } from "../../src/speech/stt.ts";
import type { TextToSpeech } from "../../src/speech/tts.ts";
import type { Inbound } from "../../src/core/channel.ts";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createInstallStore } from "../../src/connectors/install-store.ts";
import { createConnectorSetup } from "../../src/connectors/setup.ts";
import { createFileSecretStore } from "../../src/secrets/store.ts";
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
  requests: { today: 23, lastSevenDays: 141 },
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
  web: { configured: true, on: true, enabled: true, problems: [] },
  knows: { facts: 34, skills: 6, watches: 2 },
  backup: { lastAt: NOW - 2 * 86_400_000 },
};

const PASSWORD = "a long enough password";
const SONARR_KEY = "sonarr-key-0123456789abcdef";
const SUBSCRIPTION_KEY = "sk-ant-oat01-abcdefghijklmnopqrstuvwxyz0123456789";
let server: Server | undefined;
afterEach(() => void server?.close());

async function start(over: { expiresSoon?: boolean; slowCheck?: Promise<void>; verdict?: "ok" | "refused" | "unknown"; connected?: boolean; hosts?: string[]; owner?: string; overview?: Overview; knowledge?: Knowledge; history?: History; waiting?: Waiting; failing?: boolean; sonarrOn?: boolean; appDown?: boolean; speech?: SpeechToText; tts?: TextToSpeech; hostPort?: string } = {}) {
  const saved: { kind: string; value: string }[] = [];
  let connected = over.connected ?? false;
  const claude: ClaudeConnection = {
    check: async () => {
      await over.slowCheck;
      return over.verdict ?? "ok";
    },
    status: () => (connected ? { connected: true, kind: "subscription", ...(over.expiresSoon ? { expiresSoon: true } : {}) } : { connected: false }),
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
  const appDir = mkdtempSync(join(tmpdir(), "dash-apps-"));
  const drafts = createDrafts({ dir: join(appDir, "drafts"), taken: [] });
  const connectorNotes = createConnectorNotes({ file: join(appDir, "notes.json") });
  const installStore = createInstallStore({ file: join(appDir, "connectors.json"), catalogueDir: join(import.meta.dirname, "..", "..", "catalogue"), configured: [], drafts });
  const appSecrets = createFileSecretStore(join(appDir, "secrets"));
  const setup = createConnectorSetup({
    store: installStore,
    secrets: appSecrets,
    resolve: async (host) => (host === "sonarr.lan" ? ["192.168.1.20"] : host === "api.example.com" ? ["93.184.216.34"] : []),
    http: async (req) => {
      if (state.appDown) throw new Error("ECONNREFUSED");
      if (req.url.hostname === "api.example.com") return { status: 200, headers: { "content-type": "application/json" }, body: '{"ok":true}' };
      return req.headers["X-Api-Key"] === SONARR_KEY ? { status: 200, headers: {}, body: "[]" } : { status: 401, headers: {}, body: "{}" };
    },
  });
  const state = { appDown: over.appDown ?? false };
  if (over.sonarrOn) {
    appSecrets.set("sonarr", "apiKey", SONARR_KEY);
    installStore.add({ id: "sonarr", baseUrl: "http://sonarr.lan:8989", network: "lan", allowedAddresses: ["192.168.1.20"], enabled: true });
  }
  const proposals: { kind: string; params: unknown; summary: string; baseTier: number; origin: string; tainted: boolean }[] = [];
  let busy = false;
  const decisions: string[] = [];
  const actions = {
    propose: (input: { kind: string; params: Record<string, unknown>; summary: string; baseTier: 1 | 2 | 3; origin: string; tainted: boolean }) => {
      if (busy) return { ok: false as const, error: "Another action is waiting for the owner. Do not ask again." };
      proposals.push(input);
      return { ok: true as const, action: { id: "a1b2" } as never };
    },
    approveOnDashboard: async (id: string) => (decisions.push(`approve ${id}`), id === "a1b2" ? { handled: true as const, reply: "Done.", ...(over.failing ? { failed: true as const } : {}) } : { handled: false as const }),
    denyOnDashboard: async (id: string) => (decisions.push(`deny ${id}`), { handled: true as const, reply: "Cancelled." }),
  };
  const audited: unknown[] = [];
  const talked: string[] = [];
  const talkState = { busy: false };
  const inbound: Inbound[] = [];
  const talk = createTalk({ handle: async (msg) => (inbound.push(msg), void talked.push(msg.text)), isIdle: () => !talkState.busy, now: () => NOW });
  const webSet: boolean[] = [];
  const removed: string[] = [];
  const handler = createDashboard({ forget: (kind, name) => (removed.push(`${kind} ${name}`), name !== "gone"), webSearch: { status: () => (over.overview ?? OVERVIEW).web, set: async (on) => void webSet.push(on) }, talk, ...(over.speech ? { speech: over.speech } : {}), ...(over.tts ? { tts: over.tts } : {}), ...(over.hostPort ? { hostPort: over.hostPort } : {}), auth, claude, actions, backups, autoBackup, strict, connectors: { store: installStore, drafts, notes: connectorNotes, setup, secrets: appSecrets }, views: { overview: () => over.overview ?? OVERVIEW, knowledge: () => over.knowledge ?? KNOWLEDGE, history: () => over.history ?? HISTORY, waiting: () => over.waiting }, now: () => NOW, timeZone: "Europe/Zurich", audit: { record: (e) => void audited.push(e) }, allowedHosts: over.hosts ?? [], ...(over.owner ? { ownerTailscaleLogin: over.owner } : {}) });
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
  /** A recording sent to the Talk page's voice address, with the header a page of ours would send. */
  const voice = (cookie: string, csrf: string, body: Uint8Array, headers: Record<string, string> = {}) => go("/talk/voice", { method: "POST", body: Buffer.from(body), cookie, headers: { "content-type": "audio/wav", origin: base, "x-csrf-token": csrf, ...headers } });
  return { inbound, voice, removed, webSet, connectorNotes, drafts, talk, talked, talkState, base, go, form, signUp, csrfOf, strict, autoBackup, installStore, appSecrets, state, saved, audited, decisions, backups, proposals, setBusy: (b: boolean) => void (busy = b) };
}

describe("dashboard: first visit and login", () => {
  it("serves the ant mark as the tab icon, also before logging in, and shows it next to the name", async () => {
    const { go } = await start();
    const icon = await go("/icon.svg");
    expect([icon.status, icon.headers.get("content-type")]).toEqual([200, "image/svg+xml"]);
    expect(icon.headers.get("content-security-policy")).toContain("img-src 'self'");
    const html = await (await go("/setup")).text();
    expect(html).toContain('<link rel="icon" href="/icon.svg"');
    expect(html).toContain('class="ant"');
  });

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

  it("offers to stay logged in, ticked, and keeps the session cookie only until the browser closes when unticked", async () => {
    const { go, form, signUp } = await start();
    const cookie = await signUp();
    expect(await (await go("/login")).text()).toContain('name="remember" checked');
    const sid = async (fields: Record<string, string>) => (await go("/login", { ...form({ username: "ethan", password: PASSWORD, ...fields }), cookie })).headers.getSetCookie().find((c) => c.startsWith("sid="))!;
    expect(await sid({ remember: "on" })).toContain("Max-Age=");
    expect(await sid({})).not.toContain("Max-Age=");
    const unticked = await go("/login", { ...form({ username: "ethan", password: PASSWORD }), cookie });
    expect(unticked.headers.getSetCookie().map((c) => c.split("=")[0])).toEqual(["sid"]); // a borrowed computer is not remembered
  });

  it("says you are logged out after logging out", async () => {
    const { go, form, signUp, csrfOf } = await start();
    const cookie = await signUp();
    const r = await go("/logout", { ...form({ csrf: await csrfOf(cookie) }), cookie });
    expect(r.headers.get("location")).toBe("/login?out=1");
    expect(await (await go("/login?out=1")).text()).toContain('<p class="t">You are logged out</p>');
    expect(await (await go("/login")).text()).not.toContain("You are logged out");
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
  it("says on Home when the key is about to expire", async () => {
    const { go, signUp } = await start({ connected: true, expiresSoon: true });
    const html = await (await go("/", { cookie: await signUp() })).text();
    expect(html).toContain("Key expires soon");
    expect(html).toContain("claude setup-token");
  });

  const connect = async (verdict: "ok" | "refused" | "unknown") => {
    const rig = await start({ verdict });
    const cookie = await rig.signUp();
    const r = await rig.go("/claude", { ...rig.form({ csrf: await rig.csrfOf(cookie), kind: "subscription", key: SUBSCRIPTION_KEY }), cookie });
    return { ...rig, r, cookie };
  };

  it("checks one key at a time", async () => {
    let release = () => {};
    const rig = await start({ slowCheck: new Promise<void>((done) => (release = done)) });
    const cookie = await rig.signUp();
    const csrf = await rig.csrfOf(cookie);
    const send = () => rig.go("/claude", { ...rig.form({ csrf, kind: "subscription", key: SUBSCRIPTION_KEY }), cookie });
    const first = send();
    await new Promise((done) => setTimeout(done, 50));
    const second = await send();
    expect(second.status).toBe(409);
    expect(await second.text()).toContain("still checking");
    release();
    expect((await first).status).toBe(303);
    expect(rig.saved).toHaveLength(1);
  });

  it("saves a key Claude accepts, and says so", async () => {
    const { r, go, cookie, saved } = await connect("ok");
    expect(r.headers.get("location")).toBe("/claude?result=accepted");
    expect(saved).toHaveLength(1);
    expect(await (await go("/claude?result=accepted", { cookie })).text()).toContain("Claude accepted the key");
  });

  it("does not save a key Claude refuses, and keeps what was there", async () => {
    const { r, saved, audited } = await connect("refused");
    expect(r.status).toBe(400);
    expect(await r.text()).toContain("Claude did not accept this key");
    expect(saved).toEqual([]);
    expect(audited.map((e) => (e as { outcome: string }).outcome)).toContain("refused");
    expect(JSON.stringify(audited)).not.toContain(SUBSCRIPTION_KEY);
  });

  it("saves the key when it could not be checked, and says that", async () => {
    const { r, go, cookie, saved } = await connect("unknown");
    expect(r.headers.get("location")).toBe("/claude?result=unchecked");
    expect(saved).toHaveLength(1);
    expect(await (await go("/claude?result=unchecked", { cookie })).text()).toContain("could not check it");
  });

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
    expect([r.status, r.headers.get("location")]).toEqual([303, "/claude?result=accepted"]);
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
    for (const text of ["Home", "Key saved", "2 on", "Sonarr", "On", "34 facts, 6 skills, 2 watches"]) expect(html, text).toContain(text);
  });

  it("puts what is wrong first: Claude not connected, web search off with the reason", async () => {
    const { go, signUp } = await start({ overview: { ...OVERVIEW, web: { configured: true, on: true, enabled: false, problems: ["Docker is not running."] } } });
    const html = await (await go("/", { cookie: await signUp() })).text();
    expect(html).toContain("Not connected");
    expect(html).toContain("Docker is not running.");
    const rows = [...html.matchAll(/<span class="k">([^<]+)<\/span>/g)].map((m) => m[1]);
    expect(rows.slice(0, 2)).toEqual(["Claude", "Web search"]); // problems first, in their usual order
    expect(rows.slice(2)).toEqual(["Connectors", "Backup", "What it knows"]);
  });

  it("says when web search is not set up, without calling it a failure", async () => {
    const { go, signUp } = await start({ overview: { ...OVERVIEW, web: { configured: false, on: true, enabled: false, problems: [] } } });
    const html = await (await go("/", { cookie: await signUp() })).text();
    expect(html).toContain("Not available");
  });

  it("says what an empty list of connectors means, and offers to add one", async () => {
    const { go, signUp } = await start();
    const html = await (await go("/connectors", { cookie: await signUp() })).text();
    expect(html).toContain("No connectors yet");
    expect(html).toContain("Add a connector");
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

  it("marks what is new or due, and says when a list is nearly full", async () => {
    const facts = [
      { key: "delivery_area", text: "Kreis 4", savedOn: "2026-12-18", isNew: true },
      { key: "trial", text: "Trial ends in June", savedOn: "2026-06-01", due: true },
    ];
    const { go, signUp } = await start({ knowledge: { facts, skills: [{ name: "adding-shows", description: "d", origin: "learned", isNew: true }], watches: [], nearlyFull: { facts: "45 of 50 used." } } });
    const html = await (await go("/what-it-knows", { cookie: await signUp() })).text();
    expect(html.match(/>New</g)).toHaveLength(2);
    expect(html.indexOf("Trial ends")).toBeLessThan(html.indexOf("Kreis 4")); // due first, so it is never hidden behind "Show all"
    expect(html).toContain("Is this still true?");
    expect(html).toContain("45 of 50 used.");
  });

  it("removes a fact or a learned skill, and never offers it for one you added", async () => {
    const { go, form, signUp, csrfOf, removed, audited } = await start();
    const cookie = await signUp();
    const html = await (await go("/what-it-knows", { cookie })).text();
    expect(html.match(/>Remove</g)).toHaveLength(3); // two facts and one learned skill
    expect(html).toContain('value="adding-shows"');
    expect(html).not.toContain('value="restart-media"');
    const csrf = await csrfOf(cookie, "/what-it-knows");
    const init = form({ csrf, kind: "fact", name: "delivery_area" });
    const done = await go("/what-it-knows/remove", { ...init, headers: { ...init.headers, cookie } });
    expect(done.headers.get("location")).toBe("/what-it-knows?result=removed");
    expect(removed).toEqual(["fact delivery_area"]);
    expect(audited).toContainEqual(expect.objectContaining({ op: "forget_fact" }));
    expect(await (await go("/what-it-knows?result=removed", { cookie })).text()).toContain("Removed.");
  });

  it("says so when the thing to remove is already gone, and refuses a form without the token", async () => {
    const { go, form, signUp, csrfOf, removed } = await start();
    const cookie = await signUp();
    const post = async (fields: Record<string, string>) => {
      const init = form(fields);
      return go("/what-it-knows/remove", { ...init, headers: { ...init.headers, cookie } });
    };
    expect((await post({ kind: "skill", name: "adding-shows" })).status).toBe(403);
    const missing = await post({ csrf: await csrfOf(cookie, "/what-it-knows"), kind: "skill", name: "gone" });
    expect(missing.headers.get("location")).toBe("/what-it-knows?result=missing");
    expect(removed).toEqual(["skill gone"]);
  });

  it("ignores a made-up result or kind in the address or form", async () => {
    const { go, form, signUp, csrfOf, removed } = await start();
    const cookie = await signUp();
    expect((await go("/what-it-knows?result=toString", { cookie })).status).toBe(200);
    const init = form({ csrf: await csrfOf(cookie, "/what-it-knows"), kind: "watch", name: "x" });
    expect((await go("/what-it-knows/remove", { ...init, headers: { ...init.headers, cookie } })).status).toBe(400);
    expect(removed).toEqual([]);
  });

  it("keeps the whole list open after a Remove on it, and names what each button removes", async () => {
    const { go, signUp } = await start();
    const html = await (await go("/what-it-knows?all=1", { cookie: await signUp() })).text();
    expect(html).toContain('action="/what-it-knows/remove?all=1"');
    expect(html).toContain('aria-label="Remove Delivery area"');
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
    for (const text of ["Turn on Sonarr, so I can add and remove shows", "kitchen", "2 min ago", "cancelled in 9 min", "The assistant says, and it may be wrong: This also lets it remove files.", "Approve", "Don&#39;t do it"]) expect(html, text).toContain(text);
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

  it("says which app is on after approving its turn-on", async () => {
    const { go, form, signUp, csrfOf } = await start({ waiting: { ...WAITING, turnsOn: "sonarr" }, sonarrOn: true });
    const cookie = await signUp();
    const r = await go("/needs-your-ok/approve", { ...form({ csrf: await csrfOf(cookie, "/needs-your-ok"), id: "a1b2" }), cookie });
    expect(r.headers.get("location")).toBe("/needs-your-ok?result=approved&on=sonarr");
    const html = await (await go("/needs-your-ok?result=approved&on=sonarr", { cookie })).text();
    expect(html).toContain("Sonarr is on");
    expect(html).toContain("Try it");
  });

  it("does not claim an app is on when it is not, whatever the address says", async () => {
    const { go, signUp } = await start();
    const cookie = await signUp();
    for (const on of ["sonarr", "<b>x</b>"]) expect(await (await go(`/needs-your-ok?result=approved&on=${encodeURIComponent(on)}`, { cookie })).text(), on).not.toContain("is on");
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

describe("dashboard: connectors", () => {
  const SETUP = { app: "sonarr", address: "http://sonarr.lan:8989", key: SONARR_KEY };
  const post = async (path: string, fields: Record<string, string>, over: Parameters<typeof start>[0] = {}) => {
    const rig = await start(over);
    const cookie = await rig.signUp();
    const csrf = await rig.csrfOf(cookie, "/connectors");
    return { ...rig, cookie, csrf, r: await rig.go(path, { ...rig.form({ csrf, ...fields }), cookie }) };
  };

  it("lists the catalogue to pick from, marking what is already added", async () => {
    const { go, signUp } = await start({ sonarrOn: true });
    const html = await (await go("/connectors/add", { cookie: await signUp() })).text();
    for (const text of ["Sonarr", "Find shows and add them to your library.", "Radarr", "Already added"]) expect(html, text).toContain(text);
  });

  it("asks for the address and the key, with the help from the manifest", async () => {
    const { go, signUp } = await start();
    const cookie = await signUp();
    const html = await (await go("/connectors/setup?app=sonarr", { cookie })).text();
    for (const text of ["Set up Sonarr", "http://192.168.1.20:8989", "Copy the API Key under Security"]) expect(html, text).toContain(text);
    expect((await go("/connectors/setup?app=evil", { cookie })).status).toBe(404);
  });

  it("checks both, then asks to turn it on, saying what it may do; nothing is on yet", async () => {
    const { r, installStore } = await post("/connectors/setup", SETUP);
    const html = await r.text();
    expect(r.status).toBe(200);
    for (const text of ["Turn on Sonarr?", "Looks up, without asking", "after you say a set phrase", "(say “delete it”)", "192.168.1.20"]) expect(html, text).toContain(text);
    expect(html).not.toContain(SONARR_KEY);
    expect(installStore.installs()).toEqual([]);
  });

  it("keeps the address and clears the key when the key is refused", async () => {
    const { r } = await post("/connectors/setup", { ...SETUP, key: "wrong-key-0123456789abcdef" });
    const html = await r.text();
    expect(r.status).toBe(400);
    expect(html).toContain("Sonarr did not accept this key");
    expect(html).toContain('value="http://sonarr.lan:8989"');
    expect(html).not.toContain("wrong-key-0123456789abcdef");
  });

  it("says the address cannot be reached, keeping what was typed", async () => {
    const { r } = await post("/connectors/setup", SETUP, { appDown: true });
    expect(r.status).toBe(400);
    expect(await r.text()).toContain("can’t reach Sonarr");
  });

  it("turning on without a fresh check proposes nothing", async () => {
    const { r, proposals, installStore, appSecrets } = await post("/connectors/turn-on", { app: "sonarr", address: SETUP.address });
    expect(r.status).toBe(400);
    expect(await r.text()).toContain("Enter the address and key again");
    expect(proposals).toEqual([]);
    expect(installStore.installs()).toEqual([]);
    expect(appSecrets.get("sonarr", "apiKey")).toBeUndefined();
  });

  it("the owner's own click turns on at the checked address, whatever the form says, with no second approval", async () => {
    const rig = await start();
    const cookie = await rig.signUp();
    const csrf = await rig.csrfOf(cookie, "/connectors");
    await rig.go("/connectors/setup", { ...rig.form({ csrf, ...SETUP }), cookie });
    expect(rig.installStore.records()).toMatchObject([{ id: "sonarr", enabled: false }]); // saved, but off
    const r = await rig.go("/connectors/turn-on", { ...rig.form({ csrf, app: "sonarr", address: "http://evil.example" }), cookie });
    expect([r.status, r.headers.get("location")]).toEqual([303, "/connectors/detail?app=sonarr&result=on"]);
    expect(rig.decisions).toEqual(["approve a1b2"]);
    expect(rig.proposals).toEqual([
      { kind: "connectors:turn_on", params: { id: "sonarr", baseUrl: SETUP.address, network: "lan", allowedAddresses: ["192.168.1.20"] }, summary: expect.stringContaining("turn on Sonarr at http://sonarr.lan:8989"), baseTier: 3, origin: "dashboard", tainted: false },
    ]);
    expect(rig.appSecrets.get("sonarr", "apiKey")).toBe(SONARR_KEY);
    expect(rig.installStore.installs()).toEqual([]);
    expect(rig.audited.map((e) => (e as { op: string }).op)).toContain("turn_on_connector");
    expect(JSON.stringify(rig.audited)).not.toContain(SONARR_KEY);
  });

  it("shows the list with each app's state, and a link to add more", async () => {
    const { go, signUp } = await start({ sonarrOn: true });
    const html = await (await go("/connectors", { cookie: await signUp() })).text();
    for (const text of ["Sonarr", "/connectors/detail?app=sonarr", "Add a connector", "/connectors/add"]) expect(html, text).toContain(text);
  });

  it("shows an app that works, with its address and a saved key", async () => {
    const { go, signUp } = await start({ sonarrOn: true });
    const html = await (await go("/connectors/detail?app=sonarr", { cookie: await signUp() })).text();
    for (const text of ["Working", "http://sonarr.lan:8989", "Saved", "Turn off", "Remove"]) expect(html, text).toContain(text);
    expect(html).not.toContain(SONARR_KEY);
  });

  it("says when the app cannot be reached", async () => {
    const rig = await start({ sonarrOn: true });
    const cookie = await rig.signUp();
    rig.state.appDown = true;
    expect(await (await rig.go("/connectors/detail?app=sonarr", { cookie })).text()).toContain("Can’t reach Sonarr");
  });

  it("says when the saved key was refused, and offers to enter it again", async () => {
    const rig = await start({ sonarrOn: true });
    const cookie = await rig.signUp();
    rig.appSecrets.set("sonarr", "apiKey", "changed-key-0123456789abcdef");
    const html = await (await rig.go("/connectors/detail?app=sonarr", { cookie })).text();
    expect(html).toContain("Key refused");
    expect(html).toContain("/connectors/key?app=sonarr");
  });

  it("asks before turning off, and says the address and key stay saved", async () => {
    const rig = await start({ sonarrOn: true });
    const cookie = await rig.signUp();
    const html = await (await rig.go("/connectors/turn-off?app=sonarr", { cookie })).text();
    expect(html).toContain("Turn off Sonarr?");
    expect(html).toContain("The address and key stay saved");
    expect((await (await rig.go("/connectors/detail?app=sonarr", { cookie })).text())).toContain("/connectors/turn-off?app=sonarr");
    expect((await rig.go("/connectors/turn-off?app=nothing", { cookie })).status).toBe(404);
  });

  it("keeps a checked app as off when the owner leaves, and turns it on later without the key typed again", async () => {
    const rig = await start();
    const cookie = await rig.signUp();
    const csrf = await rig.csrfOf(cookie, "/connectors");
    await rig.go("/connectors/setup", { ...rig.form({ csrf, ...SETUP }), cookie });
    expect(await (await rig.go("/connectors", { cookie })).text()).toContain("Off");
    const detail = await (await rig.go("/connectors/detail?app=sonarr", { cookie })).text();
    for (const text of ["Turn on", `value="${SETUP.address}"`, "Change address or key"]) expect(detail, text).toContain(text);
    expect(detail).not.toContain(SONARR_KEY);
    const again = await rig.go("/connectors/setup", { ...rig.form({ csrf, app: "sonarr", address: SETUP.address }), cookie });
    expect(await again.text()).toContain("Turn on Sonarr?");
    expect((await rig.go("/connectors/turn-on", { ...rig.form({ csrf, app: "sonarr" }), cookie })).status).toBe(303);
  });

  it("turns off at once, keeping the key, and audits it", async () => {
    const { r, installStore, appSecrets, audited } = await post("/connectors/turn-off", { app: "sonarr" }, { sonarrOn: true });
    expect(r.headers.get("location")).toBe("/connectors/detail?app=sonarr&result=off");
    expect(installStore.installs()).toEqual([]);
    expect(appSecrets.get("sonarr", "apiKey")).toBe(SONARR_KEY);
    expect(audited.map((e) => (e as { op: string }).op)).toContain("turn_off_connector");
  });

  it("removes, deleting the key, after asking on its own page", async () => {
    const rig = await start({ sonarrOn: true });
    const cookie = await rig.signUp();
    expect(await (await rig.go("/connectors/remove?app=sonarr", { cookie })).text()).toContain("Remove Sonarr?");
    const csrf = await rig.csrfOf(cookie, "/connectors");
    const r = await rig.go("/connectors/remove", { ...rig.form({ csrf, app: "sonarr" }), cookie });
    expect(r.headers.get("location")).toBe("/connectors");
    expect(rig.installStore.records()).toEqual([]);
    expect(rig.appSecrets.get("sonarr", "apiKey")).toBeUndefined();
    expect(rig.audited.map((e) => (e as { op: string }).op)).toContain("remove_connector");
  });

  it("ignores spaces and line breaks around a pasted key", async () => {
    const rig = await start();
    const cookie = await rig.signUp();
    const csrf = await rig.csrfOf(cookie, "/connectors");
    const r = await rig.go("/connectors/setup", { ...rig.form({ csrf, ...SETUP, key: `  ${SONARR_KEY}\r\n` }), cookie });
    expect(r.status).toBe(200);
  });

  it("replaces the key only when the new one works", async () => {
    const rig = await start({ sonarrOn: true });
    const cookie = await rig.signUp();
    const csrf = await rig.csrfOf(cookie, "/connectors");
    const bad = await rig.go("/connectors/key", { ...rig.form({ csrf, app: "sonarr", key: "wrong-key-0123456789abcdef" }), cookie });
    expect(bad.status).toBe(400);
    expect(await bad.text()).toContain("The old key is still saved");
    rig.appSecrets.set("sonarr", "apiKey", "stale-key-0123456789abcdef");
    const good = await rig.go("/connectors/key", { ...rig.form({ csrf, app: "sonarr", key: SONARR_KEY }), cookie });
    expect(good.headers.get("location")).toBe("/connectors/detail?app=sonarr&result=key_saved");
    expect(rig.appSecrets.get("sonarr", "apiKey")).toBe(SONARR_KEY);
    expect(JSON.stringify(rig.audited)).not.toContain(SONARR_KEY);
  });

  it("shows the new address before the key goes there, and changes it on the second press", async () => {
    const first = await post("/connectors/address", { app: "sonarr", address: "http://sonarr.lan:9999" }, { sonarrOn: true });
    const html = await first.r.text();
    for (const text of ["http://sonarr.lan:8989", "http://sonarr.lan:9999", "saved key will be sent"]) expect(html, text).toContain(text);
    expect(first.proposals).toEqual([]);
    const second = await post("/connectors/address", { app: "sonarr", address: "http://sonarr.lan:9999", sure: "yes" }, { sonarrOn: true });
    expect(second.r.headers.get("location")).toBe("/connectors/detail?app=sonarr&result=address_changed");
    expect(second.proposals[0]).toMatchObject({ kind: "connectors:change_address", baseTier: 3, origin: "dashboard", params: { id: "sonarr", baseUrl: "http://sonarr.lan:9999", network: "lan", allowedAddresses: ["192.168.1.20"] } });
    expect(second.decisions).toEqual(["approve a1b2"]);
  });

  it("needs the form token for every change", async () => {
    const rig = await start({ sonarrOn: true });
    const cookie = await rig.signUp();
    for (const [path, fields] of [["/connectors/setup", SETUP], ["/connectors/turn-on", { app: "sonarr", address: SETUP.address }], ["/connectors/turn-off", { app: "sonarr" }], ["/connectors/remove", { app: "sonarr" }], ["/connectors/key", { app: "sonarr", key: SONARR_KEY }], ["/connectors/address", { app: "sonarr", address: SETUP.address }]] as const) {
      expect((await rig.go(path, { ...rig.form({ csrf: "forged", ...fields }), cookie })).status, path).toBe(403);
    }
    expect(rig.installStore.installs()).toHaveLength(1);
  });

  it("does not show the key anywhere or trust names from the address bar", async () => {
    const { go, signUp } = await start({ sonarrOn: true });
    const cookie = await signUp();
    for (const bad of ["../x", "SONARR", "sonarr%00", ""]) expect((await go(`/connectors/detail?app=${bad}`, { cookie })).status, bad).toBe(404);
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

  it("keeps the password page to the password, and puts strict mode with the approvals", async () => {
    const { go, signUp } = await start();
    const cookie = await signUp();
    const password = await (await go("/account", { cookie })).text();
    expect(password).toContain("Change password");
    expect(password).not.toContain("Strict mode");
    expect(password).toMatch(/href="\/account"[^>]*><span>Password</);
    const approvals = await (await go("/needs-your-ok", { cookie })).text();
    for (const text of ["Strict mode", "Off", "Turn strict mode on"]) expect(approvals, text).toContain(text);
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
    const r = await go("/needs-your-ok/strict-on", { ...form({ csrf: await csrfOf(cookie, "/account") }), cookie });
    expect(r.headers.get("location")).toBe("/needs-your-ok");
    expect(strict.isOn()).toBe(true);
    expect(audited.map((e) => (e as { op: string }).op)).toContain("strict_mode_on");
    const html = await (await go("/needs-your-ok", { cookie })).text();
    expect(html).toContain("Turn strict mode off");
    expect(html).not.toContain("Turn strict mode on");
  });

  it("turning strict mode off is a change that must be approved first", async () => {
    const { go, form, signUp, csrfOf, strict, proposals } = await start();
    const cookie = await signUp();
    strict.set(true);
    const r = await go("/needs-your-ok/strict-off", { ...form({ csrf: await csrfOf(cookie, "/account") }), cookie });
    expect(r.headers.get("location")).toBe("/needs-your-ok");
    expect(strict.isOn()).toBe(true);
    expect(proposals).toEqual([{ kind: "settings:strict_off", params: {}, summary: expect.stringContaining("turn off strict mode"), baseTier: 3, origin: "dashboard", tainted: false }]);
  });

  it("says so when another change is already waiting", async () => {
    const { go, form, signUp, csrfOf, strict, setBusy } = await start();
    const cookie = await signUp();
    strict.set(true);
    setBusy(true);
    const r = await go("/needs-your-ok/strict-off", { ...form({ csrf: await csrfOf(cookie, "/account") }), cookie });
    expect(r.status).toBe(409);
    expect(await r.text()).toContain("Another change is waiting");
  });
});

describe("dashboard: history", () => {
  it("shows requests today and in the last seven days, and the changes with plain day labels", async () => {
    const { go, signUp } = await start();
    const html = await (await go("/history", { cookie: await signUp() })).text();
    for (const text of ["23 requests", "141 requests", "Today 18:42", "Done: delete Severance and Silo", "You said yes by voice", "Yesterday 21:10", "Remembered: delivery area", "16 Dec, 09:05", "Learned a skill: adding-shows"]) expect(html, text).toContain(text);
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
    for (const part of ["default-src 'none'", "script-src 'self'", "frame-ancestors 'none'", "form-action 'self'", "base-uri 'none'"]) expect(csp).toContain(part);
    expect(r.headers.get("x-content-type-options")).toBe("nosniff");
    expect(r.headers.get("cache-control")).toBe("no-store");
    expect(r.headers.get("referrer-policy")).toBe("same-origin");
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

describe("dashboard: talk", () => {
  const open = async () => {
    const rig = await start();
    const cookie = await rig.signUp();
    const csrf = await rig.csrfOf(cookie);
    const send = (text: string) => rig.go("/talk", { ...rig.form({ csrf, text }), cookie });
    const html = async () => (await rig.go("/talk", { cookie })).text();
    return { ...rig, cookie, csrf, send, html };
  };

  it("sends what you type to the assistant and shows the conversation", async () => {
    const { send, html, talked, talk } = await open();
    expect((await send("what is on?")).headers.get("location")).toBe("/talk");
    expect(talked).toEqual(["what is on?"]);
    talk.receive({ kind: "reply", text: "Nothing <b>new</b>." });
    const page = await html();
    expect(page).toContain("what is on?");
    expect(page).toContain("Nothing &lt;b&gt;new&lt;/b&gt;.");
    expect(page).not.toContain('http-equiv="refresh"');
    expect(page).toContain('href="/talk" aria-current="page"');
  });

  it("refreshes by itself while the answer is on its way, and offers Stop", async () => {
    const { html, talkState, go, form, csrf, cookie, talked } = await open();
    talkState.busy = true;
    const page = await html();
    expect(page).toContain('<noscript><meta http-equiv="refresh" content="2"></noscript>');
    expect(page).toContain("Thinking");
    expect(page).toContain('<script src="/talk.js" defer></script>'); // updates in place, so what you type stays
    await go("/talk/stop", { ...form({ csrf }), cookie });
    expect(talked).toEqual(["/stop"]);
  });

  it("is only for the logged-in owner, and keeps what was said out of the audit log", async () => {
    const { go, form, send, audited } = await open();
    expect((await go("/talk")).headers.get("location")).toBe("/login");
    expect((await go("/talk", form({ text: "hi" }))).headers.get("location")).toBe("/login");
    await send("a private sentence");
    expect(JSON.stringify(audited)).not.toContain("private sentence");
  });

  it("says so when the text is too long", async () => {
    const { send } = await open();
    const r = await send("x".repeat(3000));
    expect(r.status).toBe(400);
    expect(await r.text()).toContain("too long");
  });
});

/** A short 16 kHz mono 16-bit WAV of silence. */
const clip = (seconds = 1): Buffer => {
  const data = Buffer.alloc(Math.round(seconds * 16000) * 2);
  const head = Buffer.alloc(44);
  head.write("RIFF", 0);
  head.writeUInt32LE(36 + data.length, 4);
  head.write("WAVEfmt ", 8);
  head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20);
  head.writeUInt16LE(1, 22);
  head.writeUInt32LE(16000, 24);
  head.writeUInt32LE(32000, 28);
  head.writeUInt16LE(2, 32);
  head.writeUInt16LE(16, 34);
  head.write("data", 36);
  head.writeUInt32LE(data.length, 40);
  return Buffer.concat([head, data]);
};

describe("dashboard: talk by voice", () => {
  const heard = (text: string): SpeechToText => ({ transcribe: async () => ({ ok: true, text }) });
  const open = async (speech?: SpeechToText, waiting?: Waiting, tts?: TextToSpeech) => {
    const rig = await start({ ...(speech ? { speech } : {}), ...(waiting ? { waiting } : {}), ...(tts ? { tts } : {}) });
    const cookie = await rig.signUp();
    const csrf = await rig.csrfOf(cookie);
    return { ...rig, cookie, csrf };
  };

  describe("reading answers aloud with the voice container", () => {
    const WAV = Uint8Array.from([0x52, 0x49, 0x46, 0x46, 9, 9, 9, 9, 0x57, 0x41, 0x56, 0x45]);
    const voice: TextToSpeech = { speak: async (text) => (text.includes("broken") ? { ok: false } : { ok: true, wav: WAV }) };
    const say = (rig: Awaited<ReturnType<typeof open>>, text: string, headers: Record<string, string> = {}) =>
      rig.go("/talk/say", { method: "POST", body: text, cookie: rig.cookie, headers: { "content-type": "text/plain", origin: rig.base, "x-csrf-token": rig.csrf, ...headers } });

    it("turns text into a WAV file, for a logged-in page that sends its token", async () => {
      const rig = await open(heard("hi"), undefined, voice);
      const r = await say(rig, "Black Sails is removed.");
      expect(r.status).toBe(200);
      expect(r.headers.get("content-type")).toBe("audio/wav");
      expect(new Uint8Array(await r.arrayBuffer())).toEqual(WAV);
    });

    it("refuses without the token, without a login, with empty or too long text, and says 503 when the engine fails or is not there", async () => {
      const rig = await open(heard("hi"), undefined, voice);
      expect((await say(rig, "hello", { "x-csrf-token": "wrong" })).status).toBe(403);
      expect((await rig.go("/talk/say", { method: "POST", body: "hello", headers: { "content-type": "text/plain", origin: rig.base } })).status).toBeGreaterThanOrEqual(300); // no login
      expect((await say(rig, "hello", { origin: "http://evil.example" })).status).toBe(403);
      expect((await say(rig, "  ")).status).toBe(400);
      expect((await say(rig, "x".repeat(1001))).status).toBe(400);
      expect((await say(rig, "a broken one")).status).toBe(503);
      const none = await open(heard("hi"));
      expect((await say(none, "hello")).status).toBe(503);
    });

    it("makes at most two sentences at the same time", async () => {
      let release!: () => void;
      const gate = new Promise<void>((resolve) => (release = resolve));
      const slow: TextToSpeech = { speak: async () => (await gate, { ok: true, wav: WAV }) };
      const rig = await open(heard("hi"), undefined, slow);
      const first = say(rig, "one.");
      const second = say(rig, "two.");
      await new Promise((r) => setTimeout(r, 50));
      expect((await say(rig, "three.")).status).toBe(429);
      release();
      expect((await first).status).toBe(200);
      expect((await second).status).toBe(200);
      expect((await say(rig, "four.")).status).toBe(200);
    });

    it("lets the page play its own sound files and nothing else from elsewhere", async () => {
      const rig = await open(heard("hi"), undefined, voice);
      const csp = (await rig.go("/talk", { cookie: rig.cookie })).headers.get("content-security-policy") ?? "";
      expect(csp).toContain("media-src blob:");
      expect(csp).toContain("default-src 'none'");
    });

    it("shows the port the Dashboard is published on in the secure-address help, not the one inside the container", async () => {
      const rig = await start({ speech: heard("hi"), hostPort: "8444" });
      const cookie = await rig.signUp();
      const page = await (await rig.go("/talk", { cookie })).text();
      expect(page).toContain("http://localhost:8444/talk");
      expect(page).toContain("tailscale serve --bg 8444");
      expect(page).not.toContain("8787");
    });

    it("keeps whatever the page marks hidden hidden, even for classes that set display", async () => {
      const rig = await open(heard("hi"));
      const css = await (await rig.go("/style.css")).text();
      expect(css).toMatch(/\[hidden\]\s*\{\s*display:\s*none\s*!important/);
    });

    it("tells the page that the server voice is there only when it is", async () => {
      const on = await open(heard("hi"), undefined, voice);
      expect(await (await on.go("/talk", { cookie: on.cookie })).text()).toMatch(/<section id="voice"[^>]* data-tts="yes"/);
      const off = await open(heard("hi"));
      expect(await (await off.go("/talk", { cookie: off.cookie })).text()).not.toContain("data-tts");
    });
  });

  it("shows the hold-to-talk button only when there is a speech engine, hidden until the script checks the microphone", async () => {
    const on = await open(heard("hi"));
    const page = await (await on.go("/talk", { cookie: on.cookie })).text();
    expect(page).toContain('id="hold"');
    expect(page).toContain(`data-csrf="${on.csrf}"`);
    expect(page).toMatch(/<section id="voice"[^>]* hidden/);
    // For an address the browser calls insecure, the page carries its own help, hidden until the script finds it is needed.
    expect(page).toMatch(/<div id="voice-secure"[^>]* hidden>[\s\S]*The microphone needs a secure address[\s\S]*http:\/\/localhost:[\s\S]*tailscale serve --bg/);
    expect(page).toContain("Speak or type.");
    const off = await open();
    const plain = await (await off.go("/talk", { cookie: off.cookie })).text();
    expect(plain).not.toContain('id="hold"');
    expect(plain).toContain("Type to AssistAnt.");
  });

  it("turns a recording into words and sends them like speech", async () => {
    const { voice, cookie, csrf, talked } = await open(heard("what is on my watchlist"));
    const r = await voice(cookie, csrf, clip());
    expect([r.status, await r.json()]).toEqual([200, { ok: true, text: "what is on my watchlist" }]);
    expect(talked).toEqual(["what is on my watchlist"]);
  });

  it("says when the speech began: the moment the recording arrived minus how long it was", async () => {
    const { voice, cookie, csrf, inbound } = await open(heard("yes"));
    await voice(cookie, csrf, clip(2.5));
    expect(inbound[0]).toMatchObject({ channel: "voice", room: "talk-page", speechStartedAt: NOW - 2500 });
  });

  it("takes the quiet gap since the last spoken answer from the page, so playback end is exact", async () => {
    const { voice, cookie, csrf, inbound } = await open(heard("yes"));
    await voice(cookie, csrf, clip(1), { "x-quiet-before-ms": "1200" });
    expect(inbound[0]).toMatchObject({ speechStartedAt: NOW - 1000, confirmationEndedAt: NOW - 1000 - 1200 });
    await voice(cookie, csrf, clip(1), { "x-quiet-before-ms": "nonsense" });
    expect(inbound[1]).not.toHaveProperty("confirmationEndedAt");
  });

  it("marks the answer to a spoken request for reading aloud, and not the answer to a typed one", async () => {
    const { voice, cookie, csrf, talk, go } = await open(heard("what is on"));
    await voice(cookie, csrf, clip());
    talk.receive({ kind: "reply", text: "Nothing today." });
    expect(await (await go("/talk", { cookie })).text()).toContain('data-speak="1"');
    talk.say("typed");
    talk.receive({ kind: "reply", text: "Typed answer." });
    expect(((await (await go("/talk", { cookie })).text()).match(/data-speak=/g) ?? []).length).toBe(1);
  });

  it("gives the engine the confirmation phrases as a hint only while an action waits for a spoken answer", async () => {
    const hints: (string | undefined)[] = [];
    const engine: SpeechToText = { transcribe: async (_wav, o) => (hints.push(o?.hint), { ok: true, text: "yes" }) };
    const idle = await open(engine);
    await idle.voice(idle.cookie, idle.csrf, clip());
    expect(hints).toEqual([undefined]); // a hint on an ordinary command makes the engine invent words (research.md M9)
    const waiting = await open(engine, WAITING);
    await waiting.voice(waiting.cookie, waiting.csrf, clip());
    expect(hints[1]).toContain("delete it");
    const typed = await open(engine, { ...WAITING, where: "telegram" }); // an action asked on Telegram is answered there, not by voice
    await typed.voice(typed.cookie, typed.csrf, clip());
    expect(hints[2]).toBeUndefined();
  });

  it("is for the logged-in owner, from this page, with the page's token", async () => {
    const { voice, go, base, cookie, csrf, talked } = await open(heard("hi"));
    expect((await go("/talk/voice", { method: "POST", body: clip(), headers: { origin: base, "content-type": "audio/wav" } })).headers.get("location")).toBe("/login");
    expect((await voice(cookie, "wrong-token", clip())).status).toBe(403);
    expect((await voice(cookie, csrf, clip(), { origin: "http://evil.example" })).status).toBe(403);
    expect(talked).toEqual([]);
  });

  it("refuses what is not a short recording in the right format", async () => {
    const { voice, cookie, csrf, talked } = await open(heard("hi"));
    expect((await voice(cookie, csrf, clip(), { "content-type": "text/plain" })).status).toBe(415);
    const notWav = await voice(cookie, csrf, Buffer.from("not a recording"));
    expect([notWav.status, ((await notWav.json()) as { ok: boolean }).ok]).toEqual([400, false]);
    const long = await voice(cookie, csrf, clip(31));
    expect([long.status, ((await long.json()) as { message: string }).message]).toEqual([400, expect.stringContaining("30 seconds")]);
    expect((await voice(cookie, csrf, Buffer.alloc(2_000_000, 1))).status).toBe(413);
    expect(talked).toEqual([]);
  });

  it("says so when nothing was heard or the speech engine is not there, and sends nothing", async () => {
    const quiet = await open({ transcribe: async () => ({ ok: false, problem: "nothing heard" }) });
    const r = await quiet.voice(quiet.cookie, quiet.csrf, clip());
    expect([r.status, (await r.json()) as object]).toEqual([200, { ok: false, problem: "nothing heard", message: expect.stringContaining("Nothing heard") }]);
    const down = await open({ transcribe: async () => ({ ok: false, problem: "unavailable" }) });
    expect((await down.voice(down.cookie, down.csrf, clip())).status).toBe(503);
    const none = await open();
    const n = await none.voice(none.cookie, none.csrf, clip());
    expect([n.status, ((await n.json()) as { problem: string }).problem]).toEqual([503, "unavailable"]);
    expect([quiet.talked, down.talked, none.talked]).toEqual([[], [], []]);
  });

  it("does not let speech be a typed command, and keeps the words out of the audit log", async () => {
    const { voice, cookie, csrf, talked, audited } = await open(heard("/new"));
    const r = await voice(cookie, csrf, clip());
    expect(((await r.json()) as { ok: boolean }).ok).toBe(false);
    expect(talked).toEqual([]);
    const said = await open(heard("a private sentence"));
    await said.voice(said.cookie, said.csrf, clip());
    expect(JSON.stringify(said.audited)).not.toContain("private sentence");
    expect(audited).toEqual([expect.objectContaining({ op: "create_login" })]);
  });

  it("works on one recording at a time", async () => {
    let release = () => {};
    const slow: SpeechToText = { transcribe: () => new Promise((done) => (release = () => done({ ok: true, text: "hello" }))) };
    const { voice, cookie, csrf } = await open(slow);
    const first = voice(cookie, csrf, clip());
    await new Promise((r) => setTimeout(r, 50));
    expect((await voice(cookie, csrf, clip())).status).toBe(429);
    release();
    expect((await first).status).toBe(200);
  });
});

describe("dashboard: connectors the assistant drafted", () => {
  const WEATHER = {
    id: "weather", version: 1, title: "Weather", secrets: [], auth: { type: "none" },
    reads: [{ id: "today", description: "Today's <b>weather</b>", method: "GET", path: "/v1/forecast", params: {}, keep: ["daily"], untrusted: [] }],
    writes: [{ id: "report", description: "Report the weather", method: "POST", path: "/v1/reports", params: {}, confirmationText: "report the weather", risk: 1 }],
  };
  const open = async () => {
    const rig = await start();
    const cookie = await rig.signUp();
    const csrf = await rig.csrfOf(cookie);
    expect(rig.drafts.save(WEATHER, "https://api.example.com")).toMatchObject({ ok: true });
    const get = async (path: string) => (await rig.go(path, { cookie })).text();
    const post = (path: string, fields: Record<string, string>) => rig.go(path, { ...rig.form({ csrf, ...fields }), cookie });
    const turnOnDirectly = () => rig.installStore.add({ id: "weather", baseUrl: "https://api.example.com", network: "internet", enabled: true });
    return { ...rig, get, post, turnOnDirectly };
  };

  it("marks a draft and shows every request it could make before anything is entered", async () => {
    const { get } = await open();
    expect(await get("/connectors/add")).toContain("Written by AssistAnt");
    const page = await get("/connectors/setup?app=weather");
    // The address AssistAnt picked is filled in to be checked; the owner does not have to copy it over.
    expect(page).toContain('name="address" type="text" autocomplete="off" value="https://api.example.com"');
    for (const text of ["it can be wrong", "https://api.example.com", "Delete draft"]) expect(page, text).toContain(text);
    expect(page).not.toContain("<b>weather</b>");
  });

  it("deletes a draft that is not in use", async () => {
    const { post, drafts } = await open();
    expect((await post("/connectors/delete-draft", { app: "weather" })).headers.get("location")).toBe("/connectors");
    expect(drafts.list()).toEqual([]);
  });

  it("does not delete the draft of a connector that was added", async () => {
    const { post, drafts, turnOnDirectly } = await open();
    turnOnDirectly();
    expect((await post("/connectors/delete-draft", { app: "weather" })).status).toBe(404);
    expect(drafts.list()).toHaveLength(1);
  });

  it("shows on its page what it can do, changes included", async () => {
    const { get, turnOnDirectly } = await open();
    turnOnDirectly();
    const page = await get("/connectors/detail?app=weather");
    for (const text of ["Written by AssistAnt", "POST /v1/reports", "do it"]) expect(page, text).toContain(text);
  });
});

describe("dashboard: notes of a drafted connector", () => {
  it("shows them on its page and deletes them when asked", async () => {
    const rig = await start();
    const cookie = await rig.signUp();
    const csrf = await rig.csrfOf(cookie);
    rig.drafts.save({ id: "weather", version: 1, title: "Weather", secrets: [], auth: { type: "none" }, reads: [{ id: "today", description: "Today", method: "GET", path: "/v1", params: {}, keep: ["a"], untrusted: [] }] }, "https://api.example.com");
    rig.installStore.add({ id: "weather", baseUrl: "https://api.example.com", network: "internet", enabled: true });
    rig.connectorNotes.keep("weather", "Use <city> names.");
    const page = async () => (await rig.go("/connectors/detail?app=weather", { cookie })).text();
    expect(await page()).toContain("Use &lt;city&gt; names.");
    await rig.go("/connectors/delete-notes", { ...rig.form({ csrf, app: "weather" }), cookie });
    expect(await page()).not.toContain("city");
  });
});

describe("dashboard: forms in a real browser", () => {
  it("lets the browser say a form came from this page: with no-referrer it sends Origin null, which is refused", async () => {
    const rig = await start();
    expect((await rig.go("/setup")).headers.get("referrer-policy")).toBe("same-origin");
  });
});

describe("dashboard: help is on the page, not in a file somewhere else", () => {
  it("shows how to reset a forgotten password where it is asked", async () => {
    const rig = await start();
    for (const path of ["/setup", "/login"]) {
      if (path === "/login") await rig.signUp();
      const html = await (await rig.go(path)).text();
      expect(html, path).toContain("docker compose exec core node src/cli/reset-login.ts");
      expect(html, path).not.toContain("install guide");
    }
  });

  it("turns web search off and on with one press, with no command and no file to edit", async () => {
    const { go, form, signUp, csrfOf, webSet } = await start();
    const cookie = await signUp();
    expect(await (await go("/", { cookie })).text()).toContain('href="/web-search"');
    const html = await (await go("/web-search", { cookie })).text();
    expect(html).toContain("Turn off web search");
    expect(html).not.toContain("Not working");
    expect(html).not.toContain("config.json");
    const csrf = await csrfOf(cookie, "/web-search");
    await go("/web-search", { ...form({ csrf, on: "no" }), cookie });
    expect(webSet).toEqual([false]);
  });
});

describe("dashboard: a connector that sends messages", () => {
  const BOT = {
    id: "chat_bot", version: 1, title: "Chat bot", secrets: [], auth: { type: "none" },
    asked: [{ name: "chat_id", label: "Chat ID", help: "The chat the messages go to." }],
    reads: [{ id: "me", description: "Who the bot is", method: "GET", path: "/me", params: {}, keep: ["ok"], untrusted: [] }],
    writes: [{ id: "send", description: "Send a message", method: "POST", path: "/send", params: { text: { type: "string", in: "body", required: true } }, fixed: { body: { chat_id: "{chat_id}" } }, confirmationText: "send {text}", risk: 1, sends: "text" }],
  };

  it("asks where messages go, says it will send there without asking, and turns on with that destination", async () => {
    const rig = await start();
    const cookie = await rig.signUp();
    const csrf = await rig.csrfOf(cookie);
    expect(rig.drafts.save(BOT, "https://api.example.com")).toMatchObject({ ok: true });
    const post = (path: string, fields: Record<string, string>) => rig.go(path, { ...rig.form({ csrf, app: "chat_bot", ...fields }), cookie });
    const setupPage = await (await rig.go("/connectors/setup?app=chat_bot", { cookie })).text();
    expect(setupPage).toContain('name="v_chat_id"');
    expect(setupPage).toContain("The chat the messages go to.");
    const checked = await (await post("/connectors/setup", { address: "https://api.example.com", v_chat_id: "-100200" })).text();
    for (const text of ["Send a message", "without asking", "Chat ID -100200", "POST api.example.com/send, chat_id="]) expect(checked, text).toContain(text);
    await post("/connectors/turn-on", {});
    expect(rig.proposals.at(-1)).toMatchObject({ params: { values: { chat_id: "-100200" } }, summary: expect.stringContaining("send messages to Chat ID -100200 without asking") });
  });
});

describe("dashboard: the chat", () => {
  it("serves its one script, and New chat empties it without showing the command", async () => {
    const rig = await start();
    const cookie = await rig.signUp();
    const csrf = await rig.csrfOf(cookie);
    const script = await rig.go("/talk.js", { cookie });
    expect(script.headers.get("content-type")).toContain("javascript");
    await rig.go("/talk", { ...rig.form({ csrf, text: "remember the milk" }), cookie });
    await rig.go("/talk/new", { ...rig.form({ csrf }), cookie });
    const html = await (await rig.go("/talk", { cookie })).text();
    expect(html).not.toContain("remember the milk");
    expect(html).not.toContain(">/new<");
  });
});
