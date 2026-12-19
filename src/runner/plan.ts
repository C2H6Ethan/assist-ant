import { join } from "node:path";
import type { ContainerInfo } from "./docker-client.ts";
import { isOwnStack, isSafeName } from "./names.ts";

export type Kind = "containers" | "stacks";
export type Verb = "restart" | "update";
export interface Operation {
  kind: Kind;
  name: string;
  verb: Verb;
}

export interface Step {
  args: string[];
  cwd: string;
  timeoutMs: number;
}
export type Plan = { steps: Step[] } | { refuse: 400 | 403 | 404 | 409; error: string };

const RESTART_CONTAINER_MS = 60_000;
const RESTART_STACK_MS = 120_000;
const UPDATE_MS = 300_000;

const NAME_LIMIT: Record<Kind, number> = { containers: 128, stacks: 64 };
const ROUTE = /^\/(containers|stacks)\/([^/]+)\/([^/]+)$/;

const refuse = (code: 400 | 403 | 404 | 409, error: string): Plan => ({ refuse: code, error });
const step = (args: string[], cwd: string, timeoutMs: number): Step => ({ args, cwd, timeoutMs });
const OWN = "the assistant's own stack is never touched";

/** `/containers/<name>/<verb>` or `/stacks/<name>/<verb>`, with a plain name and a known verb, or the reason it is refused. */
export function parseOperation(path: string): Operation | Extract<Plan, { refuse: number }> {
  const match = ROUTE.exec(path);
  if (!match) return { refuse: 404, error: "not found" };
  const kind = match[1] as Kind;
  const name = safeDecode(match[2]!);
  if (name === undefined || !isSafeName(name, NAME_LIMIT[kind])) return { refuse: 400, error: "not a valid name" };
  const verb = match[3];
  if (verb !== "restart" && verb !== "update") return { refuse: 404, error: "not found" };
  return { kind, name, verb };
}

export interface PlanContext {
  /** What Docker reports right now. */
  containers: ContainerInfo[];
  /** The names of the stack folders found in the stacks folder. */
  stackNames: string[];
  stacksDir: string;
  ownProject: string;
}

/** The fixed commands for one operation, or the reason it is refused. Pure: nothing is run here. */
export function planOperation(op: Operation, ctx: PlanContext): Plan {
  return op.kind === "containers" ? planContainer(op, ctx) : planStack(op, ctx);
}

function planContainer({ name, verb }: Operation, ctx: PlanContext): Plan {
  const container = ctx.containers.find((c) => c.name === name);
  if (!container) return refuse(404, "no such container");
  if (isOwnStack(container.project, ctx.ownProject)) return refuse(403, OWN);
  if (verb === "restart") return { steps: [step(["restart", container.id], ctx.stacksDir, RESTART_CONTAINER_MS)] };

  const { project, service } = container;
  if (!project || !service || !isSafeName(service) || !ctx.stackNames.includes(project)) {
    return refuse(409, "this container is not part of a known compose stack");
  }
  const folder = join(ctx.stacksDir, project);
  return {
    steps: [step(["compose", "pull", service], folder, UPDATE_MS), step(["compose", "up", "-d", "--no-deps", service], folder, UPDATE_MS)],
  };
}

function planStack({ name, verb }: Operation, ctx: PlanContext): Plan {
  if (isOwnStack(name, ctx.ownProject)) return refuse(403, OWN);
  if (!ctx.stackNames.includes(name)) return refuse(404, "no such stack");
  const folder = join(ctx.stacksDir, name);
  if (verb === "restart") return { steps: [step(["compose", "restart"], folder, RESTART_STACK_MS)] };
  return { steps: [step(["compose", "pull"], folder, UPDATE_MS), step(["compose", "up", "-d"], folder, UPDATE_MS)] };
}

function safeDecode(text: string): string | undefined {
  try {
    return decodeURIComponent(text);
  } catch {
    return undefined;
  }
}
