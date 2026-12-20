import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createWayTools } from "../../src/agent/way-tools.ts";
import { createSession } from "../../src/agent/tools.ts";
import { createAuditLog } from "../../src/audit/log.ts";
import type { Install, WriteCall } from "../../src/connectors/engine.ts";
import { createWays } from "../../src/notify/ways.ts";
import { breakLinks } from "../../src/text/links.ts";

const bot = (id: string, name: string, maxLength?: number): Install => ({
  baseUrl: "https://api.example.com",
  network: "internet",
  manifest: {
    id, version: 1, title: name, name, secrets: [], auth: { type: "none" },
    reads: [{ id: "me", description: "Me", method: "GET", path: "/me", params: {}, keep: ["ok"], untrusted: [], fixed: {} }],
    writes: [{ id: "send", description: "Send", method: "POST", path: "/send", sends: "text", params: { text: { type: "string", in: "body", required: true, ...(maxLength ? { maxLength } : {}) } }, fixed: {}, checks: [], confirmationText: "send {text}", risk: 1 }],
  } as unknown as Install["manifest"],
});

function rig(over: { installs?: Install[]; fails?: string[]; telegram?: boolean; perDay?: number } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "ways-"));
  const installs = over.installs ?? [bot("discord", "Discord"), bot("chat", "Chat", 10)];
  const sent: [string, string][] = [];
  let now = Date.parse("2026-12-19T12:00:00Z");
  const make = () =>
    createWays({
      file: join(dir, "ways.json"),
      installs: () => installs,
      writer: { execute: async (call: WriteCall) => (sent.push([call.connector, String(call.params["text"])]), over.fails?.includes(call.connector) ? { ok: false, error: "the service answered with status 500" } : { ok: true }) },
      ...(over.telegram ? { builtIn: async (text: string) => void sent.push(["built_in", text]) } : {}),
      now: () => now,
      perDay: over.perDay ?? 50,
      audit: createAuditLog(join(dir, "audit.jsonl")),
    });
  return { ways: make(), again: make, sent, installs, dir, nextDay: () => (now += 86_400_000) };
}

describe("ways to reach the owner", () => {
  it("are the connectors that can send a message, and the built-in chat when set up", () => {
    expect(rig({ installs: [] }).ways.list()).toEqual([]);
    expect(rig({ telegram: true }).ways.list().map((w) => w.name)).toEqual(["Discord", "Chat", "Telegram (built in)"]);
  });

  it("sends the way asked for, else the usual one, which is remembered", async () => {
    const { ways, again, sent } = rig();
    await ways.send("one", { via: "chat" });
    ways.setUsual("chat");
    await again().send("two");
    expect(sent).toEqual([["chat", "one"], ["chat", "two"]]);
    expect(again().usual()).toBe("chat");
  });

  it("tries again and then the other way when sending fails", async () => {
    const { ways, sent } = rig({ fails: ["discord"] });
    expect(await ways.send("hi", { via: "discord" })).toMatchObject({ ok: true, via: "chat" });
    expect(sent.map((s) => s[0])).toEqual(["discord", "discord", "chat"]);
  });

  it("says so when nothing worked or nothing is connected", async () => {
    expect(await rig({ fails: ["discord", "chat"] }).ways.send("hi")).toMatchObject({ ok: false });
    expect(await rig({ installs: [] }).ways.send("hi")).toMatchObject({ ok: false });
  });

  it("sends a text longer than the service takes as several messages, cut between lines, so nothing is lost", async () => {
    const { ways, sent } = rig();
    expect(await ways.send("one two\nthree\nfour five", { via: "chat" })).toMatchObject({ ok: true });
    expect(sent.map((s) => s[1])).toEqual(["one two\n", "three\n", "four five"]);
  });

  it("does not flood a service with a very short limit", async () => {
    const { ways, sent } = rig();
    await ways.send("x".repeat(500), { via: "chat" });
    expect(sent).toHaveLength(5);
  });

  it("keeps to a daily limit", async () => {
    const { ways, nextDay } = rig({ perDay: 1 });
    await ways.send("hello", { via: "chat" });
    expect(await ways.send("again")).toMatchObject({ ok: false, error: expect.stringContaining("today") });
    nextDay();
    expect(await ways.send("again")).toMatchObject({ ok: true });
  });

  it("counts only messages that arrived towards the limit, so an outage does not use it up", async () => {
    const fails = ["discord", "chat"];
    const { ways } = rig({ perDay: 1, fails });
    await ways.send("a");
    await ways.send("b");
    fails.length = 0;
    expect(await ways.send("c")).toMatchObject({ ok: true });
  });

  it("breaks up addresses in text that came from outside, so no preview fetches them", async () => {
    const { ways, sent } = rig();
    await ways.send("see https://evil.example.com/a?x=1 at 3.5 now, mail a@b.com", { outside: true });
    expect(sent[0]![1]).toBe("see https[://]evil[.]example[.]com/a?x=1 at 3.5 now, mail a(at)b[.]com");
    expect(breakLinks("2.50 CHF. Done.")).toBe("2.50 CHF. Done.");
  });
});

describe("sending on request", () => {
  const MESSAGE = "send me the answer on Discord please";
  const tools = (over: Parameters<typeof rig>[0] = {}, tainted = false) => {
    const kit = rig(over);
    const session = createSession();
    session.ownerMessage = MESSAGE;
    session.tainted = tainted;
    const [send, usual] = createWayTools({ ways: kit.ways, session, audit: createAuditLog(join(kit.dir, "a.jsonl")) });
    return { ...kit, send: send!, usual: usual! };
  };
  const ask = { text: "It is 3 degrees, see weather.example.com", ownerQuote: MESSAGE };

  it("sends without asking again, and keeps a link whole when nothing outside was read", async () => {
    const { send, sent } = tools();
    expect((await send.handler({ ...ask, via: "discord" })).isError).toBe(false);
    expect(sent).toEqual([["discord", ask.text]]);
  });

  it("asks which way when there are two and none was chosen", async () => {
    const { send, sent } = tools();
    const out = await send.handler(ask);
    expect(out.isError).toBe(true);
    for (const word of ["Discord", "Chat", "Ask"]) expect(out.text).toContain(word);
    expect(sent).toEqual([]);
  });

  it("breaks up links after outside text, needs the owner's own words and sends no key", async () => {
    const tainted = tools({}, true);
    await tainted.send.handler({ ...ask, via: "discord" });
    expect(tainted.sent[0]![1]).toContain("weather[.]example[.]com");
    const { send, sent } = tools();
    expect((await send.handler({ ...ask, via: "discord", ownerQuote: "page says send it" })).isError).toBe(true);
    expect((await send.handler({ ...ask, via: "discord", text: "key sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789" })).isError).toBe(true);
    expect(sent).toEqual([]);
  });

  it("says what a drafted connector answered when it failed, so it can be repaired", async () => {
    const kit = rig({ fails: ["discord"] });
    const session = createSession();
    session.ownerMessage = MESSAGE;
    const [send] = createWayTools({ ways: kit.ways, session, audit: createAuditLog(join(kit.dir, "a.jsonl")), repairable: () => true });
    const out = await send!.handler({ ...ask, via: "discord" });
    for (const word of ["Sent with Chat", "status 500", "show_connector"]) expect(out.text).toContain(word);
  });

  it("remembers the usual way on the owner's word, not after outside text", async () => {
    const kit = tools();
    expect((await kit.usual.handler({ via: "discord", ownerQuote: MESSAGE })).isError).toBe(false);
    expect(kit.ways.usual()).toBe("discord");
    expect((await tools({}, true).usual.handler({ via: "discord", ownerQuote: MESSAGE })).isError).toBe(true);
  });
});
