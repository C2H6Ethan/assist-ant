import { z } from "zod";
import type { AuditLog } from "../audit/log.ts";
import type { Proposer, Where } from "../confirm/proposer.ts";
import type { ConnectorEngine } from "../connectors/engine.ts";
import { extractPath, type Condition } from "../watch/evaluate.ts";
import { WATCH_KIND } from "../watch/kinds.ts";
import { checkWatch, MAX_WATCHES, type NewWatch, type WatchStore } from "../watch/store.ts";
import { squash } from "../text/squash.ts";
import { ok, recordOrRefuse, refuse, WAITING } from "./tool-output.ts";
import type { Session, ToolDefinition } from "./tools.ts";

interface WatchToolDeps {
  store: WatchStore;
  engine: ConnectorEngine;
  session: Session;
  audit: AuditLog;
  proposer: Proposer;
  origin(): Where;
}

const MAX_PARAMS_READBACK = 200;
const WORD = /^[A-Za-z0-9_-]{1,24}$/;
const one = (text: string, max: number): string => squash(text).slice(0, max);

const conditionWords = (c: Condition): string => {
  switch (c.kind) {
    case "lt": return `is below ${c.value}`;
    case "lte": return `is ${c.value} or below`;
    case "gt": return `is above ${c.value}`;
    case "gte": return `is ${c.value} or above`;
    case "eq": return `is ${JSON.stringify(c.value)}`;
    case "neq": return `is not ${JSON.stringify(c.value)}`;
    case "changed": return "changes";
    case "exists": return "is there";
  }
};

/** `watch_create`, `watch_list`, `watch_delete`. A watch is stored data that code checks on a schedule; creating or deleting one is confirmed by the owner (design S14). */
export function createWatchTools({ store, engine, session, audit, proposer, origin }: WatchToolDeps): ToolDefinition[] {
  const create: ToolDefinition = {
    name: "watch_create",
    description:
      "Set up a watch: code reads one connector operation on a schedule, looks at one value in the answer, and tells the owner when a condition is met. No model is used on later runs. " +
      "First use connector_read yourself to find the operation and the path to the value (dotted keys, such as item.price or records.0.status). The owner is asked to confirm. A watch never changes anything.",
    inputShape: {
      name: z.string().describe("Short name the owner will recognise"),
      connector: z.string(),
      op: z.string().describe("A read operation"),
      params: z.record(z.string(), z.unknown()).optional(),
      path: z.string().describe("Dotted path to the value in the answer"),
      condition: z.object({ kind: z.enum(["lt", "lte", "gt", "gte", "eq", "neq", "changed", "exists"]), value: z.union([z.string(), z.number(), z.boolean()]).optional() }),
      everyMinutes: z.number().describe("How often to check, at least 15"),
    },
    async handler(args) {
      if (session.tainted) return refuse("This conversation has read text from outside, so no watch can be set up now. Ask the owner to say it again after /new.");
      const condition = args["condition"] as Condition;
      const watch: NewWatch = {
        name: String(args["name"] ?? ""),
        target: { connector: String(args["connector"] ?? ""), op: String(args["op"] ?? ""), params: (typeof args["params"] === "object" && args["params"] !== null ? args["params"] : {}) as Record<string, unknown> },
        path: String(args["path"] ?? ""),
        condition,
        everyMinutes: Number(args["everyMinutes"]),
      };
      const problem = checkWatch(watch) ?? (store.list().length >= MAX_WATCHES ? `there is room for ${MAX_WATCHES} watches; delete one first` : undefined);
      if (problem) return refuse(`Not set up: ${problem}.`);
      const refused = recordOrRefuse(audit, { kind: "tool_call", tool: "watch_create", connector: watch.target.connector, op: watch.target.op }, "The audit log cannot be written, so nothing was done.");
      if (refused) return refused;
      // One real read now proves the operation, the parameters and the path work, before the owner is asked.
      const first = await engine.read(watch.target);
      if (!first.ok) return refuse(`That read did not work: ${first.error}`);
      if (first.tainted) session.tainted = true;
      const current = extractPath(first.data, watch.path);
      if (current === undefined) return refuse("The answer has no value at that path. Read it with connector_read and choose the path again.");
      const value = typeof current === "number" || typeof current === "boolean" || (typeof current === "string" && WORD.test(current)) ? String(current) : "text";
      // The owner hears the parameters exactly as they will run, so a long one is refused instead of shortened.
      const readsWith = Object.keys(watch.target.params).length ? JSON.stringify(watch.target.params) : "";
      if (readsWith.length > MAX_PARAMS_READBACK) return refuse("Not set up: the parameters are too long to read out. Use shorter ones.");
      const summary = `watch "${watch.name}": every ${watch.everyMinutes} minutes read ${watch.target.connector}.${watch.target.op}${readsWith ? ` ${readsWith}` : ""} and tell you when ${watch.path} ${conditionWords(condition)} (now: ${value})`;
      const result = proposer.propose({ kind: WATCH_KIND.create, params: watch as unknown as Record<string, unknown>, summary, baseTier: 1, tainted: session.tainted, ...origin() });
      return result.ok ? ok(WAITING) : refuse(result.error);
    },
  };

  const list: ToolDefinition = {
    name: "watch_list",
    description: "List the owner's watches with their id, state and how often they check.",
    inputShape: {},
    async handler() {
      const watches = store.list();
      if (watches.length === 0) return ok("There are no watches.");
      return ok(watches.map((w) => `${w.id}: ${one(w.name, 60)} (${w.state}, every ${w.everyMinutes} minutes, ${w.target.connector}.${w.target.op} ${w.path})`).join("\n"));
    },
  };

  const del: ToolDefinition = {
    name: "watch_delete",
    description: "Stop a watch. The owner is asked to confirm.",
    inputShape: { id: z.string().describe("The watch id from watch_list") },
    async handler(args) {
      const id = String(args["id"] ?? "");
      const found = store.list().find((w) => w.id === id);
      if (!found) return refuse("There is no watch with that id.");
      const result = proposer.propose({ kind: WATCH_KIND.delete, params: { id }, summary: `stop watching "${one(found.name, 60)}"`, baseTier: 1, tainted: session.tainted, ...origin() });
      return result.ok ? ok(WAITING) : refuse(result.error);
    },
  };

  return [create, list, del];
}
