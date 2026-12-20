import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createSession, connectorProposeTool } from "../../src/agent/tools.ts";
import { homeSystemPrompt } from "../../src/agent/prompt.ts";
import { createAuditLog } from "../../src/audit/log.ts";
import { createConfirmation } from "../../src/confirm/confirmation.ts";
import { createConnectorEngine } from "../../src/connectors/engine.ts";
import { parseManifest } from "../../src/connectors/manifest.ts";

const manifest = (() => {
  const parsed = parseManifest(JSON.parse(readFileSync(join(import.meta.dirname, "..", "..", "catalogue", "docker.json"), "utf8")));
  if (!parsed.ok) throw new Error(parsed.errors.join("; "));
  return parsed.manifest;
})();

function rig() {
  const confirmation = createConfirmation({ now: Date.now, newId: () => "a1", executor: { run: async () => ({ ok: true, message: "" }) } });
  const engine = createConnectorEngine({
    installs: () => [{ manifest, baseUrl: "http://10.213.57.2:8080", network: "lan", allowedAddresses: ["10.213.57.2"] }],
    secrets: { get: () => "r".repeat(32), allValues: () => ["r".repeat(32)] },
    resolve: async () => ["10.213.57.2"],
    http: async () => ({
      status: 200,
      headers: { "content-type": "application/json" },
      body: JSON.stringify([{ name: "sonarr", assistant: false }, { name: "tailscale", assistant: false }]),
    }),
  });
  const tool = connectorProposeTool({
    engine,
    session: createSession(),
    audit: createAuditLog(join(mkdtempSync(join(tmpdir(), "audit-")), "a.jsonl")),
    proposer: confirmation,
    origin: () => ({ origin: "voice", room: "kitchen" }),
  });
  return { tool, confirmation };
}

describe("restarting a container that matters (S6 manual check, automated)", () => {
  it("a plain restart is tier 1: spoken yes", async () => {
    const { tool, confirmation } = rig();
    await tool.handler({ connector: "docker", op: "restart_container", params: { name: "sonarr" } });
    expect(confirmation.current()).toMatchObject({ tier: 1 });
    expect(confirmation.confirmationText("voice", "kitchen")).toBe("I will restart the container sonarr.\nShall I?");
  });

  it("with the model's impact note about Tailscale it becomes tier 2, shows the note on its own line, and needs 'do it'", async () => {
    const { tool, confirmation } = rig();
    await tool.handler({
      connector: "docker",
      op: "restart_container",
      params: { name: "tailscale" },
      impactNote: "Tailscale is your remote access; you may lose the connection to the NAS for a minute.",
    });
    expect(confirmation.current()).toMatchObject({ tier: 2, phrase: "do it" });
    expect(confirmation.confirmationText("voice", "kitchen")).toBe(
      "I will restart the container tailscale.\nNote from the assistant: Tailscale is your remote access; you may lose the connection to the NAS for a minute.\nSay 'do it' to confirm.",
    );
  });
});

describe("the home prompt", () => {
  it("tells the model when to write an impact note, without naming any container", () => {
    const prompt = homeSystemPrompt({ operationIndex: [], writeIndex: [] });
    expect(prompt).toContain("impactNote");
    expect(prompt).toContain("remote access");
    expect(prompt).not.toMatch(/tailscale|dockge|vaultwarden/i);
  });
});
