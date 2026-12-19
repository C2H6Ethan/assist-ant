import { chmodSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createCommandExecutor } from "../../src/runner/commands.ts";

/** A stand-in "docker" program that records its arguments, so the real executor can be tested without Docker. */
function fakeDocker(script: string): { bin: string; dir: string } {
  const dir = mkdtempSync(join(tmpdir(), "fakedocker-"));
  const bin = join(dir, "docker");
  writeFileSync(bin, `#!/bin/sh\n${script}\n`);
  chmodSync(bin, 0o755);
  return { bin, dir };
}

describe("command executor", () => {
  it("runs the docker program with the arguments as given, no shell, in the folder asked for", async () => {
    const { bin, dir } = fakeDocker('printf "%s\\n" "$@" > args.txt; pwd > cwd.txt');
    const result = await createCommandExecutor({ dockerBin: bin }).run(["restart", "a; touch pwned"], { cwd: dir, timeoutMs: 5000 });
    expect(result).toEqual({ ok: true });
    const { readFileSync, existsSync } = await import("node:fs");
    expect(readFileSync(join(dir, "args.txt"), "utf8")).toBe("restart\na; touch pwned\n");
    expect(existsSync(join(dir, "pwned"))).toBe(false);
    expect(readFileSync(join(dir, "cwd.txt"), "utf8").trim()).toMatch(/fakedocker-/);
  });

  it("reports failure for a non-zero exit, and never returns the program's output", async () => {
    const { bin, dir } = fakeDocker("echo secret-output >&2; exit 3");
    const result = await createCommandExecutor({ dockerBin: bin }).run(["x"], { cwd: dir, timeoutMs: 5000 });
    expect(result).toEqual({ ok: false });
  });

  it("kills a command that runs past its time limit", async () => {
    const { bin, dir } = fakeDocker("sleep 5");
    const started = Date.now();
    const result = await createCommandExecutor({ dockerBin: bin }).run(["x"], { cwd: dir, timeoutMs: 200 });
    expect(result).toEqual({ ok: false });
    expect(Date.now() - started).toBeLessThan(3000);
  });

  it("passes only a minimal environment, not the runner's own secrets", async () => {
    process.env["RUNNER_TEST_SECRET"] = "leak-me";
    const { bin, dir } = fakeDocker("env > env.txt");
    await createCommandExecutor({ dockerBin: bin }).run(["x"], { cwd: dir, timeoutMs: 5000 });
    const { readFileSync } = await import("node:fs");
    expect(readFileSync(join(dir, "env.txt"), "utf8")).not.toContain("leak-me");
    delete process.env["RUNNER_TEST_SECRET"];
  });

  describe("projectName", () => {
    it("reads only the name from `docker compose config`", async () => {
      const { bin, dir } = fakeDocker('echo \'{"name":"media","services":{"x":{"environment":{"KEY":"secret"}}}}\'');
      expect(await createCommandExecutor({ dockerBin: bin }).projectName(dir)).toBe("media");
    });
    it("gives undefined when the command fails or answers with something else", async () => {
      expect(await createCommandExecutor({ dockerBin: fakeDocker("exit 1").bin }).projectName(fakeDocker("").dir)).toBeUndefined();
      expect(await createCommandExecutor({ dockerBin: fakeDocker("echo nonsense").bin }).projectName(fakeDocker("").dir)).toBeUndefined();
      expect(await createCommandExecutor({ dockerBin: fakeDocker("echo '{}'").bin }).projectName(fakeDocker("").dir)).toBeUndefined();
    });
  });
});
