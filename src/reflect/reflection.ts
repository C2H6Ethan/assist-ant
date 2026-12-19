import { z } from "zod";
import type { ToolDefinition, ToolOutput } from "../agent/tools.ts";
import { ok, recordOrRefuse, refuse } from "../agent/tool-output.ts";
import type { AuditLog } from "../audit/log.ts";
import type { AgentRunner } from "../core/agent-runner.ts";
import type { SkillStore } from "../skills/store.ts";
import type { DayLog } from "./day-log.ts";
import { buildReflectionInput } from "./input.ts";

export type ReflectionOutcome = "done" | "skipped" | "aborted" | "failed";

export interface Reflection {
  /** The only tools the night model gets: save and delete a learned skill. No memory, authored or config tool. */
  tools: ToolDefinition[];
  /** Opens a window: only day-log entries made at or after `sinceMs` may be cited. Tests use it directly. */
  begin(sinceMs: number): void;
  run(runner: AgentRunner, signal: AbortSignal): Promise<ReflectionOutcome>;
}

const WINDOW_MS = 24 * 3_600_000;
const RUN_TIMEOUT_MS = 5 * 60_000;

export function createReflection(deps: { skills: SkillStore; day: DayLog; audit: AuditLog; now: () => number; maxChanges: number; /** Tells the owner what changed overnight. Written by code, not by the model. */ notify?: (text: string) => Promise<void> }): Reflection {
  let windowStart: number | undefined;
  let changes = 0;
  let runSignal: AbortSignal | undefined;
  let made: string[] = [];

  /** Evidence must be entries of the open window that hold the owner's words or a structured read result. */
  const check = (tool: string, name: string, evidence: string[]): ToolOutput | undefined => {
    if (windowStart === undefined || runSignal?.aborted) return refuse("The reflection is not running.");
    if (changes >= deps.maxChanges) return refuse(`At most ${deps.maxChanges} changes a night.`);
    const entries = deps.day.since(windowStart);
    const usable = new Map(entries.filter((e) => e.kind !== "read_untrusted").map((e) => [e.id, e.kind]));
    if (evidence.length === 0 || !evidence.every((id) => usable.has(id))) return refuse("Evidence must be ids of entries of the day shown to you; entries with outside text omitted cannot be cited.");
    // Read results alone are never enough: the owner must have said something that supports the change.
    if (!evidence.some((id) => usable.get(id) === "owner")) return refuse("Cite at least one entry where the owner spoke.");
    const refused = recordOrRefuse(deps.audit, { kind: "tool_call", tool, op: name }, "The audit log cannot be written, so nothing was done.");
    if (!refused) changes += 1;
    return refused;
  };
  const evidenceOf = (args: Record<string, unknown>): string[] => (Array.isArray(args["evidence"]) ? args["evidence"].map(String) : []);
  const evidenceShape = z.array(z.string()).describe("Entry ids such as e12 from the day shown to you");

  const save: ToolDefinition = {
    name: "reflect_save_skill",
    description: "Add or improve a learned skill. Only steps that the evidence shows worked.",
    inputShape: { name: z.string(), description: z.string(), body: z.string(), evidence: evidenceShape },
    async handler(args) {
      const name = String(args["name"] ?? "");
      const evidence = evidenceOf(args);
      const refused = check("reflect_save_skill", name, evidence);
      if (refused) return refused;
      const result = deps.skills.save({ name, description: String(args["description"] ?? ""), body: String(args["body"] ?? ""), evidence });
      if (!result.ok) return refuse(result.error);
      made.push(`learned ${name}`);
      return ok();
    },
  };
  const del: ToolDefinition = {
    name: "reflect_delete_skill",
    description: "Delete a learned skill that the day showed to be wrong.",
    inputShape: { name: z.string(), evidence: evidenceShape },
    async handler(args) {
      const name = String(args["name"] ?? "");
      const refused = check("reflect_delete_skill", name, evidenceOf(args));
      if (refused) return refused;
      const result = deps.skills.delete(name);
      if (!result.ok) return refuse(result.error);
      made.push(`removed ${name}`);
      return ok();
    },
  };

  const begin = (sinceMs: number): void => {
    windowStart = sinceMs;
    changes = 0;
  };

  return {
    tools: [save, del],
    begin,
    async run(runner, signal) {
      const since = deps.now() - WINDOW_MS;
      const entries = deps.day.since(since);
      if (!entries.some((e) => e.kind === "owner" || e.kind === "read")) return "skipped";
      begin(since);
      made = [];
      // A run that hangs is stopped after five minutes, and nothing lands once it was stopped.
      const guarded = AbortSignal.any([signal, AbortSignal.timeout(RUN_TIMEOUT_MS)]);
      runSignal = guarded;
      try {
        const result = await runner.run({ profile: "reflect", prompt: buildReflectionInput({ entries, skillIndex: deps.skills.renderIndex() }), signal: guarded });
        if (made.length && deps.notify) await deps.notify(`Overnight I ${made.join(", ")}. Say "undo that" to take the last one back; /skills lists them.`).catch(() => {});
        if (guarded.aborted) return "aborted";
        return result.error ? "failed" : "done";
      } catch {
        return guarded.aborted ? "aborted" : "failed";
      } finally {
        windowStart = undefined;
        runSignal = undefined;
      }
    },
  };
}
