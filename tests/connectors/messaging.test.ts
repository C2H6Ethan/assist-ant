/* eslint-disable @typescript-eslint/no-explicit-any -- each case breaks the manifest on purpose */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createDrafts } from "../../src/connectors/drafts.ts";
import { createInstallStore } from "../../src/connectors/install-store.ts";
import { createConnectorSetup } from "../../src/connectors/setup.ts";
import { createFileSecretStore } from "../../src/secrets/store.ts";
import { createConnectorEngine, createConnectorWriter, type ConnectorEngineDeps, type HttpRequest } from "../../src/connectors/engine.ts";
import { parseManifest, type Manifest } from "../../src/connectors/manifest.ts";

const TOKEN = "123456:secret-bot-token";
const raw = {
  id: "chat_bot",
  version: 1,
  title: "Chat bot",
  secrets: ["token"],
  auth: { type: "path", secret: "token" },
  asked: [{ name: "chat_id", label: "Chat ID", help: "The chat the messages go to." }],
  reads: [{ id: "me", description: "Who the bot is", method: "GET", path: "/bot{token}/getMe", params: {}, keep: ["ok"], untrusted: [] }],
  writes: [{ id: "send", description: "Send a message", method: "POST", path: "/bot{token}/sendMessage", params: { text: { type: "string", in: "body", required: true } }, fixed: { body: { chat_id: "{chat_id}" } }, confirmationText: "send {text}", risk: 1, sends: "text" }],
};
const parse = (change: (m: typeof raw & Record<string, any>) => void = () => {}) => {
  const copy = structuredClone(raw) as typeof raw & Record<string, any>;
  change(copy);
  return parseManifest(copy);
};

describe("a connector that sends messages", () => {
  it("is valid: the key in the address, the destination asked at set-up", () => {
    expect(parse()).toMatchObject({ ok: true });
  });

  it.each([
    ["the model could pick the recipient", (m: any) => (m.writes[0].params.to = { type: "string", in: "body" })],
    ["the recipient is in the path as a parameter", (m: any) => ((m.writes[0].path = "/bot{token}/to/{to}"), (m.writes[0].params.to = { type: "string", in: "path", required: true }), (m.writes[0].confirmationText = "send {text} {to}"))],
    ["the message parameter does not exist", (m: any) => (m.writes[0].sends = "body")],
    ["the message is not text", (m: any) => (m.writes[0].params.text = { type: "integer", in: "body", required: true })],
    ["it is not a POST", (m: any) => (m.writes[0].method = "PUT")],
  ])("is refused when %s", (_name, change) => {
    expect(parse(change)).toMatchObject({ ok: false });
  });

  it.each([
    ["a placeholder nobody fills", (m: any) => (m.reads[0].path = "/bot{token}/{who}")],
    ["a fixed value naming nothing that was asked", (m: any) => (m.writes[0].fixed.body.chat_id = "{who}")],
    ["an asked name that is also the key", (m: any) => (m.asked[0].name = "token")],
    ["the key in a path without saying so", (m: any) => (m.auth = { type: "bearer", secret: "token" })],
    ["an asked value that nothing uses", (m: any) => (m.writes[0].fixed = {})],
    ["a key in the path that no path uses", (m: any) => ((m.reads[0].path = "/getMe"), (m.writes[0].path = "/sendMessage"))],
  ])("is refused with %s", (_name, change) => {
    expect(parse(change)).toMatchObject({ ok: false });
  });

  const kit = (respond = () => ({ status: 200, headers: { "content-type": "application/json" }, body: JSON.stringify({ ok: TOKEN }) })) => {
    const requests: HttpRequest[] = [];
    const manifest = (parse() as { manifest: Manifest }).manifest;
    const deps: ConnectorEngineDeps = {
      installs: () => [{ manifest, baseUrl: "https://api.chat.example", network: "internet", values: { chat_id: "-100200" } }],
      secrets: { get: () => TOKEN, allValues: () => [TOKEN] },
      resolve: async () => ["93.184.216.34"],
      http: async (req) => (requests.push(req), respond()),
    };
    return { requests, engine: createConnectorEngine(deps), writer: createConnectorWriter(deps) };
  };

  it("puts the key in the address and the destination in the body, and only the text is chosen", async () => {
    const { requests, writer } = kit();
    expect(await writer.execute({ connector: "chat_bot", op: "send", params: { text: "freezer is warm" } })).toEqual({ ok: true });
    expect(requests[0]!.url.pathname).toBe("/bot123456:secret-bot-token/sendMessage");
    expect(JSON.parse(requests[0]!.body!)).toEqual({ text: "freezer is warm", chat_id: "-100200" });
  });

  it("never shows the key: not in an answer that repeats it, not in the request shown for approval", async () => {
    const { engine } = kit();
    const read = await engine.read({ connector: "chat_bot", op: "me", params: {} });
    expect(JSON.stringify(read)).not.toContain("secret-bot-token");
    const prepared = await engine.prepareWrite({ connector: "chat_bot", op: "send", params: { text: "hi" } });
    expect(JSON.stringify(prepared)).not.toContain("secret-bot-token");
  });

  it("is not offered to the model as a change to propose, since it has its own tool", () => {
    expect(kit().engine.writeIndex()).toEqual([]);
  });
});

describe("turning a messaging connector on", () => {
  const rigSetup = () => {
    const dir = mkdtempSync(join(tmpdir(), "msg-"));
    const drafts = createDrafts({ dir: join(dir, "drafts"), taken: [] });
    expect(drafts.save(raw, "https://api.chat.example")).toMatchObject({ ok: true });
    const store = createInstallStore({ file: join(dir, "connectors.json"), catalogueDir: join(import.meta.dirname, "..", "..", "catalogue"), configured: [], drafts });
    const sent: string[] = [];
    const setup = createConnectorSetup({ store, secrets: createFileSecretStore(join(dir, "secrets")), resolve: async () => ["93.184.216.34"], http: async (r) => (sent.push(r.url.pathname), { status: 200, headers: { "content-type": "application/json" }, body: '{"ok":true}' }) });
    return { drafts, store, setup, sent };
  };
  const input = { id: "chat_bot", baseUrl: "https://api.chat.example", key: TOKEN };

  it("asks for the destination, uses it in the check, and keeps it with the connector", async () => {
    const { setup, store, sent } = rigSetup();
    expect(await setup.prepare(input)).toMatchObject({ ok: false, field: "v_chat_id" });
    expect(await setup.prepare({ ...input, values: { chat_id: "-100200" } })).toMatchObject({ ok: true });
    expect(sent[0]).toBe(`/bot${TOKEN}/getMe`);
    const staged = setup.stage("chat_bot");
    expect(staged).toMatchObject({ ok: true, values: { chat_id: "-100200" } });
    store.add({ id: "chat_bot", baseUrl: input.baseUrl, network: "internet", enabled: true, values: { chat_id: "-100200" } });
    expect(store.installs()[0]!.values).toEqual({ chat_id: "-100200" });
  });

  it.each(["a/b", "..", "has space", "x?y=1", ""])("refuses the destination %j", async (chat_id) => {
    expect(await rigSetup().setup.prepare({ ...input, values: { chat_id } })).toMatchObject({ ok: false, field: "v_chat_id" });
  });

  it("refuses a key that would change the address when it goes into it", async () => {
    expect(await rigSetup().setup.prepare({ ...input, key: "12345678/../x", values: { chat_id: "1" } })).toMatchObject({ ok: false, field: "key" });
  });

  it("waits for the owner when a repair would ask for something else", () => {
    const { drafts } = rigSetup();
    const next = structuredClone(raw);
    next.asked[0]!.help = "Somewhere else";
    expect(drafts.repair(next)).toMatchObject({ ok: true, applied: false });
  });
});
