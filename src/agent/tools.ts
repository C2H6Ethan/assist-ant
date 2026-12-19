import { z } from "zod";
import type { AuditLog } from "../audit/log.ts";
import type { Origin, Proposer } from "../confirm/proposer.ts";
import type { PackEngine } from "../packs/engine.ts";

/** State shared by all tool calls in one conversation. */
export interface Session {
  /** True once a field that holds outside text was returned (ADR 0011). */
  tainted: boolean;
  /** The owner's message the running request answers. Quotes for memory are checked against it. */
  ownerMessage?: string;
}
export const createSession = (): Session => ({ tainted: false });

export interface ToolOutput {
  text: string;
  isError: boolean;
}

/** A tool as the core sees it. The runner turns it into an SDK tool. */
export interface ToolDefinition {
  name: string;
  description: string;
  /** The arguments the model may pass, as a zod shape. */
  inputShape: z.ZodRawShape;
  handler(args: Record<string, unknown>): Promise<ToolOutput>;
}

interface PackReadDeps {
  engine: PackEngine;
  session: Session;
  audit: AuditLog;
}

const MAX_PARAMS_CHARS = 4096;

interface ParsedCall {
  pack: string;
  op: string;
  params: Record<string, unknown>;
}

/** The pack, operation and parameters of a tool call, or the refusal to give back when they are too large. */
function parseCall(args: Record<string, unknown>): ParsedCall | { refusal: ToolOutput } {
  const pack = String(args["pack"] ?? "");
  const op = String(args["op"] ?? "");
  const params = (typeof args["params"] === "object" && args["params"] !== null ? args["params"] : {}) as Record<string, unknown>;
  if (JSON.stringify(params).length > MAX_PARAMS_CHARS) return { refusal: { text: "The parameters are too large.", isError: true } };
  return { pack, op, params };
}

/** Write the call down before acting. A call that cannot be written down is refused. */
function recordOrRefuse(audit: AuditLog, tool: string, call: ParsedCall, refusal: string): ToolOutput | undefined {
  try {
    audit.record({ kind: "tool_call", tool, pack: call.pack, op: call.op, outcome: "ok", detail: { params: call.params } });
    return undefined;
  } catch {
    return { text: refusal, isError: true };
  }
}

export function packReadTool({ engine, session, audit }: PackReadDeps): ToolDefinition {
  return {
    name: "pack_read",
    description: "Run a read operation of an installed pack. Use the operation index in the system prompt.",
    inputShape: {
      pack: z.string().describe("Pack id, the part of the index line before the dot"),
      op: z.string().describe("Operation id, the part after the dot"),
      params: z.record(z.string(), z.unknown()).optional().describe("Parameters of the operation"),
    },
    async handler(args) {
      const call = parseCall(args);
      if ("refusal" in call) return call.refusal;
      const refused = recordOrRefuse(audit, "pack_read", call, "The audit log cannot be written, so nothing was run.");
      if (refused) return refused;
      const { pack, op, params } = call;
      const result = await engine.read({ pack, op, params });
      if (!result.ok) return { text: result.error, isError: true };
      if (result.tainted) session.tainted = true;
      return { text: JSON.stringify({ evidence: result.evidence, data: result.data }), isError: false };
    },
  };
}

export interface GateInput {
  hook_event_name: "PreToolUse";
  tool_name: string;
  tool_input: unknown;
  tool_use_id: string;
}
export interface GateDecision {
  decision: "allow" | "deny";
  reason?: string;
}

/** The deny hook: only the named tools may run. Every denial is written to the audit log. */
export function createToolGate(allowed: string[], audit: AuditLog): (input: GateInput) => Promise<GateDecision> {
  const allowedSet = new Set(allowed);
  return async (input) => {
    if (allowedSet.has(input.tool_name)) return { decision: "allow" };
    try {
      audit.record({ kind: "tool_denied", tool: input.tool_name, outcome: "denied" });
    } catch {
      // Denied either way.
    }
    return { decision: "deny", reason: "This tool is not available." };
  };
}

interface PackProposeDeps {
  engine: PackEngine;
  session: Session;
  audit: AuditLog;
  proposer: Proposer;
  /** Where the conversation is happening, so the confirmation uses the right channel rules. */
  origin(): { origin: Origin; room?: string };
}

/** The model may propose a write. It never confirms it, and never picks the tier or the phrase. */
export function packProposeTool({ engine, session, audit, proposer, origin }: PackProposeDeps): ToolDefinition {
  return {
    name: "pack_propose",
    description:
      "Propose a change with a write operation of an installed pack. The owner is asked to confirm; you cannot confirm it yourself. " +
      "After proposing, stop and wait; do not ask again.",
    inputShape: {
      pack: z.string().describe("Pack id"),
      op: z.string().describe("Write operation id"),
      params: z.record(z.string(), z.unknown()).optional().describe("Parameters of the operation"),
      impactNote: z.string().max(200).optional().describe("Optional: one sentence if this could affect the owner in a big way"),
    },
    async handler(args) {
      const call = parseCall(args);
      if ("refusal" in call) return call.refusal;
      const impactNote = typeof args["impactNote"] === "string" ? args["impactNote"] : undefined;
      const refused = recordOrRefuse(audit, "pack_propose", call, "The audit log cannot be written, so nothing was done.");
      if (refused) return refused;
      const { pack, op, params } = call;
      const prepared = await engine.prepareWrite({ pack, op, params });
      if (!prepared.ok) {
        if (prepared.tainted) session.tainted = true; // lookup text reached the model even though the proposal failed
        return { text: prepared.error, isError: true };
      }
      if (prepared.prepared.tainted) session.tainted = true;
      const p = prepared.prepared;
      const result = proposer.propose({
        kind: p.kind,
        params: { pack: p.pack, op: p.op, params: p.params, fills: p.fills },
        summary: p.summary,
        baseTier: p.baseTier,
        ...(p.phraseKind ? { phraseKind: p.phraseKind } : {}),
        destructive: p.destructive,
        ...(impactNote ? { impactNote } : {}),
        tainted: session.tainted,
        ...origin(),
      });
      if (!result.ok) return { text: result.error, isError: true };
      return { text: "Waiting for the owner. Do not ask again.", isError: false };
    },
  };
}
