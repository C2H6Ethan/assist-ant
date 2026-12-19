import { timingSafeEqual } from "node:crypto";
import { createServer, type Server, type ServerResponse } from "node:http";
import { join } from "node:path";
import type { ContainerInfo, DockerClient } from "./docker-client.ts";
import type { CommandExecutor } from "./commands.ts";
import { isOwnStack, isSafeName } from "./names.ts";
import { listStacks } from "./stacks.ts";

export interface RunnerDeps {
  /** The bearer secret the core sends. */
  secret: string;
  docker: DockerClient;
  stacksDir: string;
  /** The Compose project the runner itself runs in: that stack is marked, and (from S6) never touched. */
  ownProject: string;
  /** Runs the fixed docker commands for restart and update. Without it the runner only reads. */
  executor?: CommandExecutor;
}

const RESTART_CONTAINER_MS = 60_000;
const RESTART_STACK_MS = 120_000;
const UPDATE_MS = 300_000;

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

const containerView = (c: ContainerInfo, ownProject: string) => ({
  name: c.name,
  image: c.image,
  state: c.state,
  status: c.status,
  ...(c.project ? { stack: c.project } : {}),
  assistant: isOwnStack(c.project, ownProject),
});

/** The Docker host-control runner (ADR 0005, 0007, 0015). Reads only for now. */
export function createRunnerServer(deps: RunnerDeps): Server {
  const view = (c: ContainerInfo) => containerView(c, deps.ownProject);

  let busy = false; // one operation at a time

  /** Runs the commands one after the other and stops at the first failure. */
  const runAll = async (steps: { args: string[]; cwd: string; timeoutMs: number }[]): Promise<boolean> => {
    for (const step of steps) {
      if (!(await deps.executor!.run(step.args, { cwd: step.cwd, timeoutMs: step.timeoutMs })).ok) return false;
    }
    return true;
  };

  const act = async (res: ServerResponse, kind: "containers" | "stacks", rawName: string, verb: string): Promise<void> => {
    if (!deps.executor) return send(res, 405, { error: "method not allowed" });
    const name = safeDecode(rawName);
    if (name === undefined || !isSafeName(name, kind === "stacks" ? 64 : 128)) return send(res, 400, { error: "not a valid name" });
    if (verb !== "restart" && verb !== "update") return send(res, 404, { error: "not found" });

    const containers = await deps.docker.listContainers();
    let steps: { args: string[]; cwd: string; timeoutMs: number }[];
    if (kind === "containers") {
      const container = containers.find((c) => c.name === name);
      if (!container) return send(res, 404, { error: "no such container" });
      if (isOwnStack(container.project, deps.ownProject)) return send(res, 403, { error: "the assistant's own stack is never touched" });
      if (verb === "restart") {
        steps = [{ args: ["restart", name], cwd: deps.stacksDir, timeoutMs: RESTART_CONTAINER_MS }];
      } else {
        const folder = container.project && container.service && isSafeName(container.service) && stackFolder(container.project);
        if (!folder) return send(res, 409, { error: "this container is not part of a known compose stack" });
        steps = [
          { args: ["compose", "pull", container.service!], cwd: folder, timeoutMs: UPDATE_MS },
          { args: ["compose", "up", "-d", "--no-deps", container.service!], cwd: folder, timeoutMs: UPDATE_MS },
        ];
      }
    } else {
      if (isOwnStack(name, deps.ownProject)) return send(res, 403, { error: "the assistant's own stack is never touched" });
      const folder = stackFolder(name);
      if (!folder) return send(res, 404, { error: "no such stack" });
      steps =
        verb === "restart"
          ? [{ args: ["compose", "restart"], cwd: folder, timeoutMs: RESTART_STACK_MS }]
          : [
              { args: ["compose", "pull"], cwd: folder, timeoutMs: UPDATE_MS },
              { args: ["compose", "up", "-d"], cwd: folder, timeoutMs: UPDATE_MS },
            ];
    }

    if (busy) return send(res, 409, { error: "another operation is running" });
    busy = true;
    try {
      return (await runAll(steps)) ? send(res, 200, { ok: true }) : send(res, 502, { error: "the command failed" });
    } finally {
      busy = false;
    }
  };

  /** The folder of a stack that is in the stacks folder, or undefined. */
  function stackFolder(name: string): string | undefined {
    return listStacks(deps.stacksDir, [], deps.ownProject).some((s) => s.name === name) ? join(deps.stacksDir, name) : undefined;
  }

  return createServer(async (req, res) => {
    // Authentication comes before anything else, so unknown paths look the same as known ones.
    if (!authorised(req.headers.authorization, deps.secret)) return send(res, 401, { error: "unauthorised" });
    try {
      const path = (req.url ?? "").split("?")[0] ?? "";
      if (req.method === "POST") {
        const match = /^\/(containers|stacks)\/([^/]+)\/([^/]+)$/.exec(path);
        if (!match) return send(res, 404, { error: "not found" });
        return await act(res, match[1] as "containers" | "stacks", match[2]!, match[3]!);
      }
      if (req.method !== "GET") return send(res, 405, { error: "method not allowed" });
      if (path === "/containers") return send(res, 200, (await deps.docker.listContainers()).map(view));
      if (path === "/stacks") return send(res, 200, listStacks(deps.stacksDir, await deps.docker.listContainers(), deps.ownProject));
      return send(res, 404, { error: "not found" });
    } catch {
      // Docker's own error text is not passed on.
      return send(res, 502, { error: "docker is not answering" });
    }
  });
}

const safeDecode = (text: string): string | undefined => {
  try {
    return decodeURIComponent(text);
  } catch {
    return undefined;
  }
};
