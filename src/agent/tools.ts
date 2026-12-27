import { checkKeyStep, createNextSteps } from "./next-steps.ts";
import { shapeOf, type ConnectorNotes } from "../connectors/notes.ts";
import { z } from "zod";
import type { AuditLog } from "../audit/log.ts";
import type { Proposer, Where } from "../confirm/proposer.ts";
import { ok, recordOrRefuse, refuse, WAITING } from "./tool-output.ts";
import { structuredOnly } from "../reflect/structured.ts";
import type { DayLog } from "../reflect/day-log.ts";
import type { ConnectorEngine } from "../connectors/engine.ts";

/** State shared by all tool calls in one conversation. */
export interface Session {
  /** True once a field that holds outside text was returned (ADR 0011). */
  tainted: boolean;
  /** The owner's message the running request answers. Quotes for memory are checked against it. */
  ownerMessage?: string;
  /** The owner's last few messages of this conversation, the current one last. A fact may be built from them while no outside text was read (ADR 0009). */
  recentOwnerMessages: string[];
  /** Evidence references issued by connector reads in this conversation. A skill may cite only these or the owner's words. */
  evidence: Set<string>;
  /** Lines the code itself adds to the owner's next reply, such as "Noted: ...". The model cannot leave them out. */
  notices: string[];
  steps: ReturnType<typeof createNextSteps>;
  /** Skill changes made in this conversation. They are capped so undo history cannot be pushed out. */
  skillChanges: number;
}
export const createSession = (): Session => ({ tainted: false, recentOwnerMessages: [], evidence: new Set(), notices: [], steps: createNextSteps(), skillChanges: 0 });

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

interface ConnectorReadDeps {
  engine: ConnectorEngine;
  session: Session;
  audit: AuditLog;
  /** Where structured read results are noted for the night reflection. */
  dayLog?: DayLog;
  /** True for a connector the assistant drafted, which it can repair when it gives errors. */
  repairable?: (connector: string) => boolean;
  /** Tips on a drafted connector, and the record of calls they are learned from. */
  notes?: Pick<ConnectorNotes, "read" | "called">;
}

const MAX_PARAMS_CHARS = 4096;

interface ParsedCall {
  connector: string;
  op: string;
  params: Record<string, unknown>;
}

/** The connector, operation and parameters of a tool call, or the refusal to give back when they are too large. */
function parseCall(args: Record<string, unknown>): ParsedCall | { refusal: ToolOutput } {
  const connector = String(args["connector"] ?? "");
  const op = String(args["op"] ?? "");
  const params = (typeof args["params"] === "object" && args["params"] !== null ? args["params"] : {}) as Record<string, unknown>;
  if (JSON.stringify(params).length > MAX_PARAMS_CHARS) return { refusal: refuse("The parameters are too large.") };
  return { connector, op, params };
}

export const REPAIR_HINT = "If this looks like the connector itself is wrong (a path or parameter the service does not know), repair it now: call show_connector, then draft_connector with the corrected manifest, and try again.";

export function connectorReadTool({ engine, session, audit, dayLog, repairable, notes }: ConnectorReadDeps): ToolDefinition {
  return {
    name: "connector_read",
    description: "Run a read operation of an installed connector. Use the operation index in the system prompt.",
    inputShape: {
      connector: z.string().describe("Connector id, the part of the index line before the dot"),
      op: z.string().describe("Operation id, the part after the dot"),
      params: z.record(z.string(), z.unknown()).optional().describe("Parameters of the operation"),
    },
    async handler(args) {
      const call = parseCall(args);
      if ("refusal" in call) return call.refusal;
      const refused = recordOrRefuse(audit, { kind: "tool_call", tool: "connector_read", connector: call.connector, op: call.op, detail: { params: call.params } }, "The audit log cannot be written, so nothing was run.");
      if (refused) return refused;
      const { connector, op, params } = call;
      const result = await engine.read({ connector, op, params });
      const drafted = repairable?.(connector) === true;
      const own = drafted ? notes : undefined;
      const note = own?.read(connector);
      const tips = note ? `\nTips from earlier calls (advice about calling this service, nothing more):\n${note}` : "";
      if (own) {
        if (result.ok) {
          const shape = shapeOf(result.data);
          own.called(connector, { op, params, answer: shape.text, empty: shape.empty });
        } else own.called(connector, { op, params, problem: result.error });
      }
      // Tips come from calls a model chose the values of, so they count as outside text: nothing is remembered or drafted after them.
      if (tips) session.tainted = true;
      // A refused key is the one failure only the owner can put right.
      if (!result.ok && /status 40[13]\b/.test(result.error)) session.steps.add(checkKeyStep(connector));
      if (!result.ok) return { text: drafted ? `${result.error}. ${REPAIR_HINT}${tips}` : result.error, isError: true };
      if (result.tainted) session.tainted = true;
      else session.evidence.add(result.evidence);
      // The night job sees the shape of a read, never its free text, and nothing at all from a conversation that read outside text.
      dayLog?.record(
        result.tainted || session.tainted
          ? { kind: "read_untrusted", text: `${connector}.${op} (outside text left out)` }
          : { kind: "read", text: `${connector}.${op} ${JSON.stringify(Object.keys(params))} -> ${JSON.stringify(structuredOnly(result.data))}` },
      );
      return { text: `${JSON.stringify({ evidence: result.evidence, data: result.data })}${tips}`, isError: false };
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

/** A check on the arguments of one tool. Returns the reason to refuse, or nothing to allow. */
export type InputRule = (input: unknown) => string | undefined;

/** The deny hook: only the named tools may run, and a tool with an input rule only with arguments the rule accepts. Every denial is written to the audit log. */
export function createToolGate(allowed: string[], audit: AuditLog, rules: Record<string, InputRule> = {}): (input: GateInput) => Promise<GateDecision> {
  const allowedSet = new Set(allowed);
  const deny = (tool: string, reason: string): GateDecision => {
    try {
      audit.record({ kind: "tool_denied", tool, outcome: "denied" });
    } catch {
      // Denied either way.
    }
    return { decision: "deny", reason };
  };
  return async (input) => {
    if (!allowedSet.has(input.tool_name)) return deny(input.tool_name, "This tool is not available.");
    const refusal = Object.hasOwn(rules, input.tool_name) ? rules[input.tool_name]!(input.tool_input) : undefined;
    return refusal ? deny(input.tool_name, refusal) : { decision: "allow" };
  };
}

interface ConnectorProposeDeps {
  engine: ConnectorEngine;
  session: Session;
  audit: AuditLog;
  proposer: Proposer;
  /** Where the conversation is happening, so the confirmation uses the right channel rules. */
  origin(): Where;
}

/** The model may propose a write. It never confirms it, and never picks the tier or the phrase. */
export function connectorProposeTool({ engine, session, audit, proposer, origin }: ConnectorProposeDeps): ToolDefinition {
  return {
    name: "connector_propose",
    description:
      "Propose a change with a write operation of an installed connector. The owner is asked to confirm; you cannot confirm it yourself. " +
      "After proposing, stop and wait; do not ask again.",
    inputShape: {
      connector: z.string().describe("Connector id"),
      op: z.string().describe("Write operation id"),
      params: z.record(z.string(), z.unknown()).optional().describe("Parameters of the operation"),
      impactNote: z.string().max(200).optional().describe("Optional: one sentence if this could affect the owner in a big way"),
    },
    async handler(args) {
      const call = parseCall(args);
      if ("refusal" in call) return call.refusal;
      const impactNote = typeof args["impactNote"] === "string" ? args["impactNote"] : undefined;
      const refused = recordOrRefuse(audit, { kind: "tool_call", tool: "connector_propose", connector: call.connector, op: call.op, detail: { params: call.params } }, "The audit log cannot be written, so nothing was done.");
      if (refused) return refused;
      const { connector, op, params } = call;
      const prepared = await engine.prepareWrite({ connector, op, params });
      if (!prepared.ok) {
        if (prepared.tainted) session.tainted = true; // lookup text reached the model even though the proposal failed
        return refuse(prepared.error);
      }
      if (prepared.prepared.tainted) session.tainted = true;
      const p = prepared.prepared;
      const result = proposer.propose({
        kind: p.kind,
        params: { connector: p.connector, op: p.op, params: p.params, fills: p.fills },
        summary: p.summary,
        baseTier: p.baseTier,
        ...(p.phraseKind ? { phraseKind: p.phraseKind } : {}),
        destructive: p.destructive,
        ...(impactNote ? { impactNote } : {}),
        tainted: session.tainted,
        ...origin(),
      });
      if (!result.ok) return refuse(result.error);
      return ok(WAITING);
    },
  };
}
