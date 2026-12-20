import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ContainerInfo } from "../../src/runner/docker-client.ts";
import type { CommandExecutor, CommandResult } from "../../src/runner/commands.ts";
import { createRunnerServer } from "../../src/runner/server.ts";

const SECRET = "runner-secret-0123456789";
const containers: ContainerInfo[] = [
  { id: "c1000000000", name: "sonarr", image: "sonarr", state: "running", status: "Up", project: "media-center", service: "sonarr" },
  { id: "c2000000000", name: "media-center-radarr-1", image: "radarr", state: "running", status: "Up", project: "media-center", service: "radarr" },
  { id: "c3000000000", name: "assist-ant", image: "me", state: "running", status: "Up", project: "assistant", service: "core" },
  { id: "c4000000000", name: "loner", image: "alpine", state: "running", status: "Up" },
];

interface Call { args: string[]; cwd: string; timeoutMs: number }
let calls: Call[];
let result: CommandResult;
let hold: Promise<void> | undefined;
let projectNames: Record<string, string | undefined>;
let stacksDir: string;
let server: ReturnType<typeof createRunnerServer>;
let base: string;

const executor: CommandExecutor = {
  async run(args, opts) {
    calls.push({ args, cwd: opts.cwd, timeoutMs: opts.timeoutMs });
    if (hold) await hold;
    return result;
  },
  // The name Compose gives a folder: the folder's own name unless a test says otherwise.
  async projectName(cwd) {
    const folder = cwd.split("/").pop()!;
    return folder in projectNames ? projectNames[folder] : folder;
  },
};
const post = async (path: string, auth = true) => {
  const res = await fetch(`${base}${path}`, { method: "POST", headers: auth ? { authorization: `Bearer ${SECRET}` } : {} });
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
};

beforeEach(async () => {
  calls = [];
  result = { ok: true };
  hold = undefined;
  projectNames = {};
  stacksDir = mkdtempSync(join(tmpdir(), "stacks-"));
  for (const name of ["media-center", "assistant"]) {
    mkdirSync(join(stacksDir, name));
    writeFileSync(join(stacksDir, name, "compose.yaml"), "services: {}");
  }
  server = createRunnerServer({ secret: SECRET, docker: { usage: async () => undefined, listContainers: async () => containers }, stacksDir, ownProject: "assistant", executor });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterEach(() => new Promise<void>((r) => server.close(() => r())));

describe("restart a container", () => {
  it("runs one fixed command with the container's name and answers ok", async () => {
    expect(await post("/containers/sonarr/restart")).toEqual({ status: 200, body: { ok: true } });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ args: ["restart", containers.find((c) => c.name === "sonarr")!.id], timeoutMs: 60_000 });
  });

  it("refuses the assistant's own container and stack, without running anything", async () => {
    expect((await post("/containers/assist-ant/restart")).status).toBe(403);
    expect((await post("/containers/assist-ant/update")).status).toBe(403);
    expect(calls).toEqual([]);
  });

  it("refuses a name Docker does not report", async () => {
    expect((await post("/containers/ghost/restart")).status).toBe(404);
    expect(calls).toEqual([]);
  });

  it.each(["-rf", "--all", "a%20b", "..%2Fetc", "sonarr%3Bls", "sonarr%0Als", "%2e%2e", "x".repeat(300)])("refuses the name %s before any lookup", async (name) => {
    const res = await post(`/containers/${name}/restart`);
    expect([400, 404]).toContain(res.status);
    expect(calls).toEqual([]);
  });
});

describe("update a container", () => {
  it("pulls the service's image, then recreates only that service, inside its stack folder", async () => {
    expect((await post("/containers/media-center-radarr-1/update")).status).toBe(200);
    expect(calls.map((c) => c.args)).toEqual([
      ["compose", "pull", "radarr"],
      ["compose", "up", "-d", "--no-deps", "radarr"],
    ]);
    expect(calls.every((c) => c.cwd === join(stacksDir, "media-center") && c.timeoutMs === 300_000)).toBe(true);
  });

  it("refuses a container that is not part of a compose stack", async () => {
    expect((await post("/containers/loner/update")).status).toBe(409);
    expect(calls).toEqual([]);
  });

  it("stops after a failed pull and does not recreate anything", async () => {
    result = { ok: false };
    expect((await post("/containers/sonarr/update")).status).toBe(502);
    expect(calls).toHaveLength(1);
  });
});

describe("stacks", () => {
  it("restarts a stack with one compose command in its folder", async () => {
    expect((await post("/stacks/media-center/restart")).status).toBe(200);
    expect(calls).toEqual([{ args: ["compose", "restart"], cwd: join(stacksDir, "media-center"), timeoutMs: 120_000 }]);
  });

  it("updates a stack: pull, then up -d, five minutes each", async () => {
    expect((await post("/stacks/media-center/update")).status).toBe(200);
    expect(calls.map((c) => [c.args, c.timeoutMs])).toEqual([
      [["compose", "pull"], 300_000],
      [["compose", "up", "-d"], 300_000],
    ]);
  });

  it("refuses the assistant's own stack and any stack that is not in the stacks folder", async () => {
    expect((await post("/stacks/assistant/restart")).status).toBe(403);
    expect((await post("/stacks/assistant/update")).status).toBe(403);
    expect((await post("/stacks/ghost/restart")).status).toBe(404);
    expect((await post("/stacks/..%2Fmedia-center/restart")).status).toBe(400);
    expect(calls).toEqual([]);
  });
});

describe("the folder is not always the project name (review of S6)", () => {
  it("refuses a stack folder that Compose would name like the assistant's own project", async () => {
    projectNames = { "media-center": "assistant" }; // a `name:` line or COMPOSE_PROJECT_NAME in .env
    expect((await post("/stacks/media-center/update")).status).toBe(403);
    expect((await post("/stacks/media-center/restart")).status).toBe(403);
    expect(calls).toEqual([]);
  });

  it("refuses a container update when its stack folder is really the assistant's", async () => {
    projectNames = { "media-center": "assistant" };
    expect((await post("/containers/sonarr/update")).status).toBe(403);
    expect(calls).toEqual([]);
  });

  it("refuses when Compose cannot say what the folder's project is", async () => {
    projectNames = { "media-center": undefined };
    expect((await post("/stacks/media-center/restart")).status).toBe(403);
    expect(calls).toEqual([]);
  });

  it("still allows a stack whose Compose name differs from its folder, when that name is not the assistant's", async () => {
    projectNames = { "media-center": "media" };
    expect((await post("/stacks/media-center/restart")).status).toBe(200);
  });
});

describe("the write API in general", () => {
  it("needs the secret, and answers 401 before anything else", async () => {
    expect((await post("/containers/sonarr/restart", false)).status).toBe(401);
    expect(calls).toEqual([]);
  });

  it("knows no other verbs and no other methods", async () => {
    for (const path of ["/containers/sonarr/stop", "/containers/sonarr/remove", "/containers/sonarr", "/stacks/media-center/down", "/stacks/media-center"]) {
      expect([404, 405]).toContain((await post(path)).status);
    }
    const put = await fetch(`${base}/containers/sonarr/restart`, { method: "PUT", headers: { authorization: `Bearer ${SECRET}` } });
    expect(put.status).toBe(405);
    expect(calls).toEqual([]);
  });

  it("runs one operation at a time: a second request meanwhile gets 409", async () => {
    let release!: () => void;
    hold = new Promise<void>((r) => (release = r));
    const first = post("/stacks/media-center/restart");
    await new Promise((r) => setTimeout(r, 30));
    expect((await post("/containers/sonarr/restart")).status).toBe(409);
    release();
    expect((await first).status).toBe(200);
    expect((await post("/containers/sonarr/restart")).status).toBe(200);
  });

  it("reports a failed command without any of its text", async () => {
    result = { ok: false };
    const res = await post("/containers/sonarr/restart");
    expect(res.status).toBe(502);
    expect(JSON.stringify(res.body)).not.toMatch(/stderr|docker:|error from/i);
  });
});
