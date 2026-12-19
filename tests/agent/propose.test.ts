import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createAuditLog } from "../../src/audit/log.ts";
import { createSession, connectorProposeTool } from "../../src/agent/tools.ts";
import type { ProposalInput, ProposeResult } from "../../src/confirm/proposer.ts";
import type { HttpRequest } from "../../src/connectors/engine.ts";
import { json, setup } from "../connectors/engine-kit.ts";

const routes = (req: HttpRequest) => {
  if (req.url.pathname === "/api/colors") return json([{ id: 1, name: "yellow" }, { id: 2, name: "blue" }]);
  if (req.url.pathname === "/api/notes/7") return json({ id: 7, title: "Groceries" });
  return json({}, 404);
};
const audit = () => createAuditLog(join(mkdtempSync(join(tmpdir(), "audit-")), "a.jsonl"));

function build(over: { tainted?: boolean; propose?: (i: ProposalInput) => ProposeResult } = {}) {
  const proposals: ProposalInput[] = [];
  const session = createSession();
  session.tainted = over.tainted ?? false;
  const { engine, requests } = setup({ respond: routes });
  const tool = connectorProposeTool({
    engine,
    session,
    audit: audit(),
    proposer: { propose: over.propose ?? ((i) => (proposals.push(i), { ok: true, action: {} as never })) },
    origin: () => ({ origin: "telegram" }),
  });
  return { tool, proposals, requests, session };
}

describe("connector_propose tool", () => {
  it("turns a checked write into a proposal and tells the model to wait", async () => {
    const { tool, proposals } = build();
    const out = await tool.handler({ connector: "notes", op: "create_note", params: { title: "Milk", colorId: 2 } });
    expect(out).toMatchObject({ isError: false });
    expect(out.text).toContain("Waiting for the owner. Do not ask again.");
    expect(proposals).toHaveLength(1);
    expect(proposals[0]).toMatchObject({
      kind: "notes.create_note",
      summary: "create the note 'Milk' in blue",
      baseTier: 1,
      origin: "telegram",
      tainted: false,
    });
  });

  it("marks the proposal tainted when the session read outside text, so code raises its tier", async () => {
    const { tool, proposals } = build({ tainted: true });
    await tool.handler({ connector: "notes", op: "create_note", params: { title: "Milk", colorId: 2 } });
    expect(proposals[0]?.tainted).toBe(true);
  });

  it("passes a destructive flag and phrase kind from the manifest, and an impact note from the model", async () => {
    const { tool, proposals } = build();
    await tool.handler({ connector: "notes", op: "delete_note_purge", params: { id: 7 }, impactNote: "This is the shopping list" });
    expect(proposals[0]).toMatchObject({ destructive: true, phraseKind: "delete", baseTier: 2, impactNote: "This is the shopping list" });
  });

  it("gives the model the valid choices when a check fails, and proposes nothing", async () => {
    const { tool, proposals } = build();
    const out = await tool.handler({ connector: "notes", op: "create_note", params: { title: "Milk", colorId: 9 } });
    expect(out.isError).toBe(true);
    expect(out.text).toContain("yellow");
    expect(proposals).toHaveLength(0);
  });

  it("reports that another action is already waiting", async () => {
    const { tool } = build({ propose: () => ({ ok: false, error: "Another action is waiting for the owner. Do not ask again." }) });
    const out = await tool.handler({ connector: "notes", op: "create_note", params: { title: "Milk", colorId: 2 } });
    expect(out.isError).toBe(true);
    expect(out.text).toContain("waiting");
  });

  it("keeps the values the executor needs, but never lets the model choose the tier or the phrase", async () => {
    const { tool, proposals } = build();
    await tool.handler({ connector: "notes", op: "delete_note_purge", params: { id: 7 }, baseTier: 1, phraseKind: "generic", tier: 1 });
    expect(proposals[0]).toMatchObject({ baseTier: 2, phraseKind: "delete" });
    expect(proposals[0]?.params).toMatchObject({ connector: "notes", op: "delete_note_purge", params: { id: 7 }, fills: { noteTitle: "Groceries" } });
  });
});
