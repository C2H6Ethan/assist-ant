import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createDraftTool } from "../../src/agent/draft-tools.ts";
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
  return { out, audited };
};

describe("draft_connector", () => {
  it("saves a draft and sends the owner to the Dashboard", async () => {
    const { out } = await call();
    expect(out.isError).toBe(false);
    expect(out.text).toContain("Dashboard");
    expect(drafts.list().map((d) => d.manifest.id)).toEqual(["weather"]);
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
