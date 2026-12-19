import { z } from "zod";
import type { AuditLog } from "../audit/log.ts";
import type { PackEngine } from "../packs/engine.ts";

/** State shared by all tool calls in one conversation. */
export interface Session {
  /** True once a field that holds outside text was returned (ADR 0011). */
  tainted: boolean;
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
      const pack = String(args["pack"] ?? "");
      const op = String(args["op"] ?? "");
      const params = (typeof args["params"] === "object" && args["params"] !== null ? args["params"] : {}) as Record<string, unknown>;
      if (JSON.stringify(params).length > MAX_PARAMS_CHARS) {
        return { text: "The parameters are too large.", isError: true };
      }
      // Refuse to act when the call cannot be written down.
      try {
        audit.record({ kind: "tool_call", tool: "pack_read", pack, op, outcome: "ok", detail: { params } });
      } catch {
        return { text: "The audit log cannot be written, so nothing was run.", isError: true };
      }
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
