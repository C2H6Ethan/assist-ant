import { execFile } from "node:child_process";

/** The outcome of a command. Its output is never kept: it could hold anything, including secrets. */
export type CommandResult = { ok: boolean };

export interface CommandExecutor {
  /** Runs `docker <args>` in `cwd`. No shell, a time limit, a minimal environment. */
  run(args: string[], opts: { cwd: string; timeoutMs: number }): Promise<CommandResult>;
}

export interface CommandExecutorOptions {
  /** The docker program. Default "docker". */
  dockerBin?: string;
}

export function createCommandExecutor(options: CommandExecutorOptions = {}): CommandExecutor {
  const dockerBin = options.dockerBin ?? "docker";
  // Only what docker needs. The runner's own secrets and settings stay out of the child.
  const env: Record<string, string> = { PATH: process.env["PATH"] ?? "/usr/local/bin:/usr/bin:/bin", HOME: "/tmp" };
  if (process.env["DOCKER_HOST"]) env["DOCKER_HOST"] = process.env["DOCKER_HOST"];

  return {
    run: (args, { cwd, timeoutMs }) =>
      new Promise((resolve) => {
        execFile(dockerBin, args, { cwd, timeout: timeoutMs, env, shell: false, maxBuffer: 1024 * 1024, killSignal: "SIGKILL" }, (error) =>
          resolve({ ok: error === null }),
        );
      }),
  };
}
