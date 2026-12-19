import { readFileSync } from "node:fs";
import { createCommandExecutor } from "./commands.ts";
import { createDockerClient } from "./docker-client.ts";
import { createRunnerServer } from "./server.ts";

// The Docker host-control runner. Its own container, its own secret, reachable only on the control network.
const env = (name: string, fallback?: string): string => {
  const value = process.env[name] ?? fallback;
  if (value === undefined || value === "") {
    console.error(`${name} must be set`);
    process.exit(1);
  }
  return value;
};

const secret = readFileSync(env("RUNNER_SECRET_FILE"), "utf8").trim();
if (secret.length < 16) {
  console.error("the runner secret must be at least 16 characters");
  process.exit(1);
}
// One setting for both our client and the docker CLI: DOCKER_HOST=unix:///path/to/socket.
const docker = createDockerClient(env("DOCKER_HOST", "unix:///var/run/docker.sock").replace(/^unix:\/\//, ""));

// The stack this runner belongs to is found from its own container's Compose label, so no setting can go stale.
// Without it the runner could not tell which stack is the assistant's, so it refuses to start.
const ownProject = await docker.projectOf(env("HOSTNAME")).catch(() => undefined);
if (!ownProject) {
  console.error("could not find the runner's own Compose project; it will not start without it");
  process.exit(1);
}

if (env("STACKS_DIR") === "/var/empty") throw new Error("set STACKS_DIR to the folder that holds your compose stacks (see docs/install.md)");
const server = createRunnerServer({ secret, docker, stacksDir: env("STACKS_DIR"), ownProject, executor: createCommandExecutor() });
server.listen(Number(env("PORT", "8080")), "0.0.0.0", () => console.log(`runner listening, own stack "${ownProject}"`));
