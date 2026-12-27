import { z } from "zod";
import { chosenWay } from "./way-tools.ts";
import type { Ways } from "../notify/ways.ts";
import type { AuditLog } from "../audit/log.ts";
import type { Proposer, Where } from "../confirm/proposer.ts";
import type { ConnectorEngine } from "../connectors/engine.ts";
import { extractPath, type Condition } from "../watch/evaluate.ts";
import { WATCH_KIND } from "../watch/kinds.ts";
import { checkWatch, MAX_WATCHES, MIN_INTERVAL_MINUTES, STATE_WORDS, type NewWatch, type ReadTarget, type WatchStore } from "../watch/store.ts";
import { looksLikeSecret } from "../secrets/guard.ts";
import { squash } from "../text/squash.ts";
import { ok, recordOrRefuse, refuse, WAITING } from "./tool-output.ts";
import type { Session, ToolDefinition } from "./tools.ts";

interface WatchToolDeps {
  /** How the owner can be reached; a watch without one would tell nobody. */
  ways: Pick<Ways, "list" | "usual">;
  store: WatchStore;
  engine: ConnectorEngine;
  session: Session;
  audit: AuditLog;
  proposer: Proposer;
  origin(): Where;
  /** True for a connector on the owner's own network. */
  isLocal(connector: string): boolean;
  /** Set when web tasks are set up: then pages can be watched too. */
  web?: { enabled(): boolean; holdsPersonalData(text: string): boolean };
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
    case "contains": return `contains ${JSON.stringify(c.value)}`;
    case "changed": return "changes";
    case "exists": return "is there";
  }
};

/** `watch_create`, `watch_list`, `watch_delete`. A watch is stored data that code checks on a schedule; creating or deleting one is confirmed by the owner (design S14). */
export function createWatchTools({ store, engine, session, audit, proposer, origin, web, ways, isLocal }: WatchToolDeps): ToolDefinition[] {
  const via = z.string().optional().describe("The id of the way to tell them; leave out when the owner named none");
  const create: ToolDefinition = {
    name: "watch_create",
    description:
      "Set up a watch: code reads one connector operation on a schedule, looks at one value in the answer, and tells the owner when a condition is met. No model is used on later runs. " +
      "First use connector_read yourself to find the operation and the path to the value (dotted keys, such as item.price; in a list pick the item by a field, such as name=sonarr.status, never by its position). For \"tell me when it is done or up again\", set once: it checks every minute (every 15 minutes for a service on the internet), tells once and is gone. The owner is asked to confirm. A watch never changes anything.",
    inputShape: {
      name: z.string().describe("Short name the owner will recognise"),
      connector: z.string(),
      op: z.string().describe("A read operation"),
      params: z.record(z.string(), z.unknown()).optional(),
      path: z.string().describe("Dotted path to the value in the answer"),
      condition: z.object({ kind: z.enum(["lt", "lte", "gt", "gte", "eq", "neq", "contains", "changed", "exists"]), value: z.union([z.string(), z.number(), z.boolean()]).optional() }),
      everyMinutes: z.number().describe("How often to check, at least 15; ignored with once"),
      once: z.boolean().optional().describe("Tell once, then the watch is gone"),
      via,
    },
    async handler(args) {
      const condition = args["condition"] as Condition;
      const way = chosenWay(ways, args["via"]);
      if ("problem" in way) return refuse(way.problem);
      const watch: NewWatch & { target: ReadTarget } = {
        via: way.id,
        name: String(args["name"] ?? ""),
        target: { connector: String(args["connector"] ?? ""), op: String(args["op"] ?? ""), params: (typeof args["params"] === "object" && args["params"] !== null ? args["params"] : {}) as Record<string, unknown> },
        path: String(args["path"] ?? ""),
        condition,
        // Once: often, but only where it hammers nobody else's service.
        everyMinutes: args["once"] === true ? (isLocal(String(args["connector"] ?? "")) ? 1 : MIN_INTERVAL_MINUTES) : Number(args["everyMinutes"]),
        ...(args["once"] === true ? { once: true } : {}),
      };
      const problem = checkWatch(watch) ?? (store.list().length >= MAX_WATCHES ? `there is room for ${MAX_WATCHES} watches; delete one first` : undefined);
      if (problem) return refuse(`Not set up: ${problem}.`);
      const refused = recordOrRefuse(audit, { kind: "tool_call", tool: "watch_create", connector: watch.target.connector, op: watch.target.op }, "The audit log cannot be written, so nothing was done.");
      if (refused) return refused;
      // One real read now proves the operation, the parameters and the path work, before the owner is asked.
      const first = await engine.read({ ...watch.target, whole: true });
      if (!first.ok) return refuse(`That read did not work: ${first.error}`);
      if (first.tainted) session.tainted = true;
      const current = extractPath(first.data, watch.path);
      // Waiting for something to appear (a date not announced yet) is what "exists" is for.
      // A mistyped path would wait for ever without a word, so at least the place it starts in has to be there.
      const steps = watch.path.split(".");
      const mayAppear = condition.kind === "exists" && (steps.length === 1 || extractPath(first.data, steps[0]!) !== undefined);
      if (current === undefined && !mayAppear) return refuse("The answer has no value at that path. Read it with connector_read and choose the path again, or use the condition exists to wait for it to appear.");
      const value = current === undefined || current === null ? "not there yet" : typeof current === "number" || typeof current === "boolean" || (typeof current === "string" && WORD.test(current)) ? String(current) : "text";
      // The owner hears the parameters exactly as they will run, so a long one is refused instead of shortened.
      const readsWith = Object.keys(watch.target.params).length ? JSON.stringify(watch.target.params) : "";
      if (readsWith.length > MAX_PARAMS_READBACK) return refuse("Not set up: the parameters are too long to read out. Use shorter ones.");
      const every = watch.everyMinutes === 1 ? "every minute" : `every ${watch.everyMinutes} minutes`;
      const often = watch.once ? `${every}, for at most 2 hours,` : every;
      // In plain words, with nothing left out: "name=sonarr.status" is heard as "sonarr status".
      const words = (text: string) => text.replaceAll("_", " ");
      const looksAt = words(steps.map((s) => s.slice(s.indexOf("=") + 1)).join(" "));
      const summary = `watch "${watch.name}": ${often}${watch.once ? "" : ","} check ${watch.target.connector} ${words(watch.target.op)}${readsWith ? ` ${readsWith}` : ""} and tell you ${watch.once ? "once " : ""}when ${looksAt} ${conditionWords(condition)} (now: ${value}), on ${way.name}`;
      const result = proposer.propose({ kind: WATCH_KIND.create, params: watch as unknown as Record<string, unknown>, summary, baseTier: 1, tainted: session.tainted, ...origin() });
      return result.ok ? ok(WAITING) : refuse(result.error);
    },
  };

  const createWeb: ToolDefinition = {
    name: "watch_create_web",
    description:
      "Watch something on the open web (a price on a shop page, whether tickets are on sale): a browsing agent checks it at most once a day and reports one number or word, which code compares. " +
      "Write one complete instruction naming what to find and where, with a page address if you have one. Include no personal details. The owner is asked to confirm; the first check runs right after.",
    inputShape: {
      name: z.string().describe("Short name the owner will recognise"),
      instruction: z.string().describe("What value to find, in full"),
      condition: z.object({ kind: z.enum(["lt", "lte", "gt", "gte", "eq", "neq", "changed"]), value: z.union([z.string(), z.number(), z.boolean()]).optional() }),
      everyDays: z.number().describe("Days between checks, 1 to 7"),
      via,
    },
    async handler(args) {
      if (!web?.enabled()) return refuse("Web tasks are off. The owner can see why on the Dashboard.");
      if (session.tainted) return refuse("This conversation has read text from outside, so no watch can be set up now. Ask the owner to say it again after /new (spoken: 'new chat').");
      const condition = args["condition"] as Condition;
      const instruction = squash(String(args["instruction"] ?? ""));
      const days = Number(args["everyDays"]);
      const way = chosenWay(ways, args["via"]);
      if ("problem" in way) return refuse(way.problem);
      const watch: NewWatch = { name: squash(String(args["name"] ?? "")), target: { web: instruction }, path: "", condition, everyMinutes: days * 1440, via: way.id };
      const problem = checkWatch(watch) ?? (store.list().length >= MAX_WATCHES ? `there is room for ${MAX_WATCHES} watches; delete one first` : undefined);
      if (problem) return refuse(`Not set up: ${problem}.`);
      if (looksLikeSecret(instruction) || web.holdsPersonalData(instruction)) return refuse("Not set up: a watch must not hold passwords or personal details, because it is sent to websites again and again.");
      const refused = recordOrRefuse(audit, { kind: "tool_call", tool: "watch_create_web", detail: { length: instruction.length } }, "The audit log cannot be written, so nothing was done.");
      if (refused) return refused;
      const often = days === 1 ? "once a day" : `every ${days} days`;
      const summary = `watch "${watch.name}": ${often}, have the web agent do this: "${instruction}" and tell you when ${condition.kind === "changed" ? "the value changes" : `the value ${conditionWords(condition)}`}, on ${way.name}`;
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
      return ok(watches.map((w) => `${w.id}: ${one(w.name, 60)} (${STATE_WORDS[w.state]}, every ${w.everyMinutes} minutes, ${"web" in w.target ? `web: ${one(w.target.web, 100)}` : `${w.target.connector}.${w.target.op} ${w.path}`})`).join("\n"));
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

  return [create, ...(web ? [createWeb] : []), list, del];
}
