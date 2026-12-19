import { timingSafeEqual } from "node:crypto";
import { createServer, type Server, type ServerResponse } from "node:http";
import type { ContainerInfo, DockerClient } from "./docker-client.ts";
import { isOwnStack } from "./names.ts";
import { listStacks } from "./stacks.ts";

export interface RunnerDeps {
  /** The bearer secret the core sends. */
  secret: string;
  docker: DockerClient;
  stacksDir: string;
  /** The Compose project the runner itself runs in: that stack is marked, and (from S6) never touched. */
  ownProject: string;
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

  return createServer(async (req, res) => {
    // Authentication comes before anything else, so unknown paths look the same as known ones.
    if (!authorised(req.headers.authorization, deps.secret)) return send(res, 401, { error: "unauthorised" });
    if (req.method !== "GET") return send(res, 405, { error: "method not allowed" });
    try {
      if (req.url === "/containers") return send(res, 200, (await deps.docker.listContainers()).map(view));
      if (req.url === "/stacks") return send(res, 200, listStacks(deps.stacksDir, await deps.docker.listContainers(), deps.ownProject));
      return send(res, 404, { error: "not found" });
    } catch {
      // Docker's own error text is not passed on.
      return send(res, 502, { error: "docker is not answering" });
    }
  });
}
