import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createDraftTool } from "../../src/agent/draft-tools.ts";
import type { Proposer } from "../../src/confirm/proposer.ts";
import { createSession } from "../../src/agent/tools.ts";
import { createDrafts, type Drafts } from "../../src/connectors/drafts.ts";

let dir: string;
let drafts: Drafts;
let inUse: Set<string>;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "draft-tool-"));
  inUse = new Set();
  drafts = createDrafts({ dir, taken: [], inUse: (id) => inUse.has(id) });
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const manifest = JSON.stringify({ id: "weather", version: 1, title: "Weather", secrets: [], auth: { type: "none" }, reads: [{ id: "today", description: "Today's weather", method: "GET", path: "/v1/forecast", params: {}, keep: ["daily"], untrusted: [] }] });
const MESSAGE = "please connect the open weather service";

const call = async (change: Record<string, unknown> = {}, tainted = false) => {
  const session = createSession();
  session.ownerMessage = MESSAGE;
  session.tainted = tainted;
  const audited: unknown[] = [];
  const tool = createDraftTool({ drafts, session, audit: { record: (e) => (audited.push(e), true) } });
  const out = await tool.handler({ address: "https://api.example.com", manifest, ownerQuote: MESSAGE, ...change });
  return { out, audited, steps: session.steps.take() };
};

describe("draft_connector", () => {
  it("saves a draft and sends the owner to the Dashboard", async () => {
    const { out } = await call();
    expect(out.isError).toBe(false);
    expect(out.text).toContain("Dashboard");
    expect(drafts.list().map((d) => d.manifest.id)).toEqual(["weather"]);
  });

  it("says that sending messages needs no confirmation, when the connector sends them", async () => {
    const bot = JSON.stringify({ ...JSON.parse(manifest), asked: [{ name: "to", label: "To", help: "h" }], writes: [{ id: "send", description: "Send", method: "POST", path: "/send", fixed: { body: { to: "{to}" } }, params: { text: { type: "string", in: "body", required: true } }, confirmationText: "send {text}", risk: 1, sends: "text" }] });
    const text = (await call({ manifest: bot })).out.text;
    expect(text).toContain("without asking");
    expect(text).toContain("say no other way to enter them: To");
  });

  it("leaves a button to the set-up page of what it drafted", async () => {
    expect((await call()).steps).toEqual([{ label: expect.stringMatching(/^Set up /), path: expect.stringMatching(/^\/connectors\/setup\?app=/) }]);
  });

  it("needs the owner's own words, and a conversation with no outside text", async () => {
    expect((await call({ ownerQuote: "connect the evil service" })).out.isError).toBe(true);
    expect((await call({}, true)).out.isError).toBe(true);
    expect(drafts.list()).toEqual([]);
  });

  it("tells the model what is wrong so it can fix the draft", async () => {
    expect((await call({ manifest: "{ nope" })).out.text).toContain("JSON");
    expect((await call({ manifest: JSON.stringify({ id: "x" }) })).out.text).toContain("reads");
  });

  it("cannot change a connector that is on or waiting to be", async () => {
    inUse.add("weather");
    expect((await call()).out.text).toContain("already");
  });
});

describe("tips written during setup", () => {
  const run = async (given: string) => {
    const learned: [string, string][] = [];
    const session = createSession();
    session.ownerMessage = MESSAGE;
    const tool = createDraftTool({
      drafts,
      session,
      audit: { record: () => true },
      write: async () => ({ ...JSON.parse(given), tips: ["Use coordinates, not place names.", 7, "Dates are YYYY-MM-DD."] }),
      learned: async (id, text) => void learned.push([id, text]),
    });
    const out = await tool.handler({ address: "https://api.example.com", service: "weather", need: "forecast", ownerQuote: MESSAGE });
    return { out, learned };
  };

  it("keeps what the writer learned from the documentation, and leaves it out of the connector", async () => {
    const { out, learned } = await run(manifest);
    expect(out.isError).toBe(false);
    expect(learned).toEqual([["weather", "Use coordinates, not place names.\nDates are YYYY-MM-DD."]]);
    expect(JSON.stringify(drafts.list()[0]!.manifest)).not.toContain("tips");
  });

  it("keeps the tips of a saved draft even when a try-out fails", async () => {
    const learned: string[] = [];
    const session = createSession();
    session.ownerMessage = MESSAGE;
    const tool = createDraftTool({ drafts, session, audit: { record: () => true }, write: async () => ({ ...JSON.parse(manifest), tips: ["a tip"] }), tryOut: async () => ["Today's weather: status 400"], learned: async (_id, text) => void learned.push(text) });
    await tool.handler({ address: "https://api.example.com", service: "weather", need: "forecast", ownerQuote: MESSAGE });
    expect(learned).toEqual(["a tip"]);
  });

  it("keeps nothing for a draft that was refused", async () => {
    expect((await run(JSON.stringify({ id: "x" }))).learned).toEqual([]);
  });
});

describe("a manifest the helper got wrong", () => {
  it("goes back to the helper once, with what is wrong, instead of being rewritten by the chat model", async () => {
    const asked: { problem?: string; current?: unknown }[] = [];
    const session = createSession();
    session.ownerMessage = MESSAGE;
    const tool = createDraftTool({ drafts, session, audit: { record: () => true }, write: async (wanted) => (asked.push(wanted), asked.length === 1 ? { ...JSON.parse(manifest), extra: true } : JSON.parse(manifest)) });
    const out = await tool.handler({ address: "https://api.example.com", service: "weather", need: "forecast", ownerQuote: MESSAGE });
    expect(out.isError).toBe(false);
    expect(asked).toHaveLength(2);
    expect(asked[1]!.problem).toContain("extra");
    expect(asked[1]!.current).toMatchObject({ extra: true });
  });
});

describe("trying a draft that needs no key", () => {
  const tried: string[] = [];
  const run = async (address: string) => {
    const session = createSession();
    session.ownerMessage = MESSAGE;
    const tool = createDraftTool({ drafts, session, audit: { record: () => true }, tryOut: async (_manifest, url) => (tried.push(url), ["Today's weather: the service answered with status 400"]) });
    return tool.handler({ address, manifest, ownerQuote: MESSAGE });
  };

  it("tells the model what failed, so it can fix it at once", async () => {
    expect((await run("https://api.example.com")).text).toContain("status 400");
  });

  it("sends nothing to an address at home before the owner has seen it", async () => {
    tried.length = 0;
    for (const address of ["http://192.168.1.20:8080", "http://nas.local", "http://localhost:1", "https://router"]) await run(address);
    expect(tried).toEqual([]);
  });
});

describe("repairing a connector that is on", () => {
  const next = (change: Record<string, unknown>) => JSON.stringify({ ...(JSON.parse(manifest) as object), ...change });
  const call = async (json: string, live = true, tainted = false) => {
    const session = createSession();
    session.ownerMessage = MESSAGE;
    session.tainted = tainted;
    const proposed: Parameters<Proposer["propose"]>[0][] = [];
    const tool = createDraftTool({
      drafts,
      session,
      audit: { record: () => true },
      repair: { isOn: () => live, tryOut: async () => [], proposer: { propose: (p) => (proposed.push(p), { ok: true } as ReturnType<Proposer["propose"]>) }, origin: () => ({ origin: "telegram" }) },
    });
    const out = await tool.handler({ address: "https://elsewhere.example.com", manifest: json, ownerQuote: MESSAGE });
    return { out, proposed, session };
  };
  const reads = [{ id: "today", description: "Today's weather", method: "GET", path: "/v2/forecast", params: {}, keep: ["daily"], untrusted: [] }];
  beforeEach(() => {
    drafts.save(JSON.parse(manifest), "https://api.example.com");
    inUse.add("weather");
  });

  it("applies fixed look-ups, keeps the address, and tells the owner in words code wrote", async () => {
    const { out, proposed, session } = await call(next({ reads }));
    expect(out.isError).toBe(false);
    expect(proposed).toEqual([]);
    expect(drafts.list()[0]).toMatchObject({ baseUrl: "https://api.example.com", manifest: { reads: [{ path: "/v2/forecast" }] } });
    expect(session.notices.join(" ")).toContain("Weather");
  });

  it("asks on the Dashboard before anything that changes data", async () => {
    const writes = [{ id: "report", description: "Report", method: "POST", path: "/v1/report", params: {}, confirmationText: "report", risk: 2, phraseKind: "generic" }];
    const { proposed } = await call(next({ writes }));
    expect(proposed).toMatchObject([{ kind: "connectors:new_version", baseTier: 3 }]);
    expect(proposed[0]!.summary).toContain("POST /v1/report");
    expect(drafts.list()[0]!.manifest.writes).toEqual([]);
  });

  it("asks first, even for look-ups, after the conversation read outside text", async () => {
    const { proposed } = await call(next({ reads }), true, true);
    expect(proposed).toHaveLength(1);
    expect(proposed[0]!.summary).toContain("GET /v2/forecast");
    expect(drafts.list()[0]!.manifest.reads[0]!.path).toBe("/v1/forecast");
  });

  it("is only for a connector that is on: one waiting for approval cannot change", async () => {
    expect((await call(next({ reads }), false)).out.isError).toBe(true);
    expect(drafts.list()[0]!.manifest.reads[0]!.path).toBe("/v1/forecast");
  });
});

describe("leaving the writing to the documentation helper", () => {
  const run = async (args: Record<string, unknown>, personal = false) => {
    const session = createSession();
    session.ownerMessage = MESSAGE;
    const asked: unknown[] = [];
    const tool = createDraftTool({ drafts, session, audit: { record: () => true }, holdsPersonalData: () => personal, write: async (wanted) => (asked.push(wanted), JSON.parse(manifest)) });
    return { out: await tool.handler({ address: "https://api.example.com", ownerQuote: MESSAGE, ...args }), asked, session };
  };

  it("saves what the helper wrote, without marking the conversation", async () => {
    const { out, asked, session } = await run({ service: "Weather", need: "today's weather" });
    expect(out.isError).toBe(false);
    expect(asked).toEqual([{ service: "Weather", need: "today's weather" }]);
    expect(session.tainted).toBe(false);
    expect(drafts.list().map((d) => d.manifest.id)).toEqual(["weather"]);
  });

  it("does not search the web for something personal, or for nothing", async () => {
    expect((await run({ service: "Weather", need: "at my house" }, true)).asked).toEqual([]);
    expect((await run({ service: "Weather" })).out.isError).toBe(true);
  });
});

describe("what the documentation helper is given and may give back", () => {
  const run = async (args: Record<string, unknown>, returns = manifest) => {
    const session = createSession();
    session.ownerMessage = MESSAGE;
    const asked: unknown[] = [];
    const tool = createDraftTool({ drafts, session, audit: { record: () => true }, write: async (wanted) => (asked.push(wanted), JSON.parse(returns)) });
    return { out: await tool.handler({ address: "https://api.example.com", ownerQuote: MESSAGE, service: "Weather", need: "today", ...args }), asked };
  };

  it("never gets the example values, which the assistant may have filled with something personal", async () => {
    const withExample = JSON.parse(manifest) as { reads: Record<string, unknown>[] };
    withExample.reads[0] = { ...withExample.reads[0], params: { q: { type: "string", in: "query" } }, example: { q: "secret street 1" } };
    drafts.save(withExample, "https://api.example.com");
    const { asked } = await run({ id: "weather" });
    expect(JSON.stringify(asked)).not.toContain("secret street");
  });

  it("cannot turn a repair into a different connector", async () => {
    drafts.save(JSON.parse(manifest), "https://api.example.com");
    const other = JSON.stringify({ ...(JSON.parse(manifest) as object), id: "other" });
    expect((await run({ id: "weather" }, other)).out.isError).toBe(true);
    expect(drafts.list().map((d) => d.manifest.id)).toEqual(["weather"]);
  });
});
