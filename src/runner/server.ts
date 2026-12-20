import { timingSafeEqual } from "node:crypto";
import { createServer, type Server, type ServerResponse } from "node:http";
import type { CommandExecutor } from "./commands.ts";
import type { ContainerInfo } from "./docker-client.ts";
import type { DockerClient } from "./docker-client.ts";
import { isOwnStack } from "./names.ts";
import { parseOperation, planOperation, type Step } from "./plan.ts";
import { listStacks } from "./stacks.ts";

export interface RunnerDeps {
  /** The bearer secret the core sends. */
  secret: string;
  docker: DockerClient;
  stacksDir: string;
  /** The Compose project the runner itself runs in: that stack is marked and never touched. */
  ownProject: string;
  /** Runs the fixed docker commands for restart and update. Without it the runner only lists. */
  executor?: CommandExecutor;
}

const send = (res: ServerResponse, status: number, body?: unknown): void => {
  res.statusCode = status;
  if (body === undefined) return void res.end();
  res.setHeader("content-type", "application/json");
  res.end(JSON.stringify(body));
};

/** Compared in constant time, so the secret cannot be guessed from how fast a wrong one is refused. */
function authorised(header: string | undefined, secret: string): boolean {
  const given = Buffer.from(header?.startsWith("Bearer ") ? header.slice(7) : "");
  const wanted = Buffer.from(secret);
  return given.length === wanted.length && timingSafeEqual(given, wanted);
}

/** Docker puts health only into its status sentence. As one word it can be compared. */
export const healthOf = (status: string): "healthy" | "unhealthy" | "starting" | "none" =>
  status.includes("(healthy)") ? "healthy" : status.includes("(unhealthy)") ? "unhealthy" : status.includes("(health: starting)") ? "starting" : "none";

const containerView = (c: ContainerInfo, ownProject: string) => ({
  name: c.name,
  image: c.image,
  state: c.state,
  status: c.status,
  health: healthOf(c.status),
  ...(c.project ? { stack: c.project } : {}),
  assistant: isOwnStack(c.project, ownProject),
});

/** The Docker host-control runner (ADR 0005, 0007, 0015): list, restart and update, one operation at a time. */
export function createRunnerServer(deps: RunnerDeps): Server {
  let busy = false;

  /**
   * The folder name is not always the Compose project name (a `name:` line, COMPOSE_PROJECT_NAME in .env, a
   * different case). So before touching a folder, ask Compose itself what project it would be, and refuse the
   * assistant's own. If that cannot be found out, nothing runs.
   */
  const folderIsOwn = async (step: Step): Promise<boolean> => {
    const project = await deps.executor!.projectName(step.cwd);
    return project === undefined || isOwnStack(project, deps.ownProject);
  };

  const act = async (res: ServerResponse, path: string): Promise<void> => {
    const { executor } = deps;
    if (!executor) return send(res, 405, { error: "method not allowed" });
    const op = parseOperation(path);
    if ("refuse" in op) return send(res, op.refuse, { error: op.error });

    const plan = planOperation(op, {
      containers: await deps.docker.listContainers(),
      stackNames: listStacks(deps.stacksDir, [], deps.ownProject).map((s) => s.name),
      stacksDir: deps.stacksDir,
      ownProject: deps.ownProject,
    });
    if ("refuse" in plan) return send(res, plan.refuse, { error: plan.error });

    // Checked and set with no await in between, so two requests cannot both pass.
    if (busy) return send(res, 409, { error: "another operation is running" });
    busy = true;
    try {
      const folders = [...new Set(plan.steps.filter((s) => s.cwd !== deps.stacksDir).map((s) => s.cwd))];
      for (const folder of folders) {
        if (await folderIsOwn({ args: [], cwd: folder, timeoutMs: 0 })) return send(res, 403, { error: "the assistant's own stack is never touched" });
      }
      for (const step of plan.steps) {
        if (!(await executor.run(step.args, { cwd: step.cwd, timeoutMs: step.timeoutMs })).ok) return send(res, 502, { error: "the command failed" });
      }
      return send(res, 200, { ok: true });
    } finally {
      busy = false;
    }
  };

  return createServer(async (req, res) => {
    // Authentication comes before anything else, so unknown paths look the same as known ones.
    if (!authorised(req.headers.authorization, deps.secret)) return send(res, 401, { error: "unauthorised" });
    try {
      const path = (req.url ?? "").split("?")[0] ?? "";
      if (req.method === "POST") return await act(res, path);
      if (req.method !== "GET") return send(res, 405, { error: "method not allowed" });
      if (path === "/containers") return send(res, 200, (await deps.docker.listContainers()).map((c) => containerView(c, deps.ownProject)));
      if (path === "/usage") {
        const running = (await deps.docker.listContainers()).filter((c) => c.state === "running");
        // Docker takes about a second for each, so they are asked at the same time. One that fails is left out.
        const used = await Promise.all(running.map(async (c) => ({ name: c.name, ...(await deps.docker.usage(c.id).catch(() => undefined)) })));
        return send(res, 200, used.filter((u) => u.memoryMB !== undefined).sort((a, b) => b.memoryMB! - a.memoryMB!));
      }
      if (path === "/stacks") return send(res, 200, listStacks(deps.stacksDir, await deps.docker.listContainers(), deps.ownProject));
      return send(res, 404, { error: "not found" });
    } catch {
      // Docker's own error text is not passed on.
      return send(res, 502, { error: "docker is not answering" });
    }
  });
}

