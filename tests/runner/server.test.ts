import { usageOf } from "../../src/runner/docker-client.ts";
import { healthOf } from "../../src/runner/server.ts";
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createRunnerServer } from "../../src/runner/server.ts";
import type { ContainerInfo, DockerClient } from "../../src/runner/docker-client.ts";

const SECRET = "runner-secret-0123456789";
const containers: ContainerInfo[] = [
  { id: "c1000000000", name: "sonarr", image: "lscr.io/linuxserver/sonarr:latest", state: "running", status: "Up 3 days (healthy)", project: "media-center" },
  { id: "c2000000000", name: "radarr", image: "lscr.io/linuxserver/radarr:latest", state: "exited", status: "Exited (0) 2 hours ago", project: "media-center" },
  { id: "c3000000000", name: "assist-ant", image: "assist-ant:1", state: "running", status: "Up 1 hour", project: "assistant" },
  { id: "c4000000000", name: "loner", image: "alpine", state: "running", status: "Up 5 minutes" },
];

let stacksDir: string;
let server: ReturnType<typeof createRunnerServer>;
let base: string;

const get = async (path: string, headers: Record<string, string> = { authorization: `Bearer ${SECRET}` }) => {
  const res = await fetch(`${base}${path}`, { headers });
  return { status: res.status, body: res.headers.get("content-type")?.includes("json") ? await res.json() : await res.text() };
};

beforeEach(async () => {
  stacksDir = mkdtempSync(join(tmpdir(), "stacks-"));
  for (const name of ["media-center", "assistant", "empty-folder"]) mkdirSync(join(stacksDir, name));
  writeFileSync(join(stacksDir, "media-center", "compose.yaml"), "services: {}");
  writeFileSync(join(stacksDir, "assistant", "docker-compose.yml"), "services: {}");
  writeFileSync(join(stacksDir, "a-file.txt"), "not a stack");
  mkdirSync(join(stacksDir, "bad name!"));
  writeFileSync(join(stacksDir, "bad name!", "compose.yaml"), "services: {}");
  const docker: DockerClient = {
    listContainers: async () => containers,
    usage: async (id) => (id === "c4000000000" ? undefined : { memoryMB: id === "c1000000000" ? 100 : 300, limitMB: 7686, cpuPercent: 1.5 }),
  };
  server = createRunnerServer({ secret: SECRET, docker, stacksDir, ownProject: "assistant" });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterEach(() => new Promise<void>((r) => server.close(() => r())));

describe("runner authentication", () => {
  it("refuses a request without the secret, with a wrong one, or with a prefix of it", async () => {
    for (const headers of [{}, { authorization: "Bearer wrong" }, { authorization: `Bearer ${SECRET.slice(0, 10)}` }, { authorization: SECRET }]) {
      expect((await get("/containers", headers)).status).toBe(401);
    }
  });

  it("answers an unauthenticated request the same way for known and unknown paths", async () => {
    expect((await get("/nope", {})).status).toBe(401);
  });
});

describe("GET /containers", () => {
  it("lists every container with name, image, state, status and stack, and marks the assistant's own", async () => {
    const { status, body } = await get("/containers");
    expect(status).toBe(200);
    expect(body).toEqual([
      { name: "sonarr", image: "lscr.io/linuxserver/sonarr:latest", state: "running", status: "Up 3 days (healthy)", health: "healthy", stack: "media-center", assistant: false },
      { name: "radarr", image: "lscr.io/linuxserver/radarr:latest", state: "exited", status: "Exited (0) 2 hours ago", health: "none", stack: "media-center", assistant: false },
      { name: "assist-ant", image: "assist-ant:1", state: "running", status: "Up 1 hour", health: "none", stack: "assistant", assistant: true },
      { name: "loner", image: "alpine", state: "running", status: "Up 5 minutes", health: "none", assistant: false },
    ]);
  });
});

describe("GET /stacks", () => {
  it("lists stack folders that hold a compose file, with how many containers run, and marks the assistant's own", async () => {
    const { body } = await get("/stacks");
    expect(body).toEqual([
      { name: "assistant", running: 1, total: 1, assistant: true },
      { name: "media-center", running: 1, total: 2, assistant: false },
    ]);
  });

  it("skips folders without a compose file, files, and names that are not plain names", async () => {
    const names = ((await get("/stacks")).body as { name: string }[]).map((s) => s.name);
    expect(names).not.toContain("empty-folder");
    expect(names).not.toContain("a-file.txt");
    expect(names).not.toContain("bad name!");
  });

  it("skips a stack folder that is a link pointing elsewhere", async () => {
    const outside = mkdtempSync(join(tmpdir(), "outside-"));
    writeFileSync(join(outside, "compose.yaml"), "services: {}");
    symlinkSync(outside, join(stacksDir, "sneaky"));
    const names = ((await get("/stacks")).body as { name: string }[]).map((s) => s.name);
    expect(names).not.toContain("sneaky");
  });
});

describe("everything else", () => {
  it("refuses other methods and unknown paths, and nothing is a write yet", async () => {
    for (const path of ["/containers/sonarr/restart", "/stacks/media-center/update", "/../etc/passwd", "/containers/../stacks"]) {
      const res = await fetch(`${base}${path}`, { method: "POST", headers: { authorization: `Bearer ${SECRET}` } });
      expect([404, 405]).toContain(res.status);
    }
    expect((await get("/unknown")).status).toBe(404);
  });

  it("reports a Docker failure without its text", async () => {
    const broken = createRunnerServer({
      secret: SECRET,
      docker: { usage: async () => undefined, listContainers: async () => { throw new Error("connect ECONNREFUSED /var/run/docker.sock token=abc"); } },
      stacksDir,
      ownProject: "assistant",
    });
    await new Promise<void>((r) => broken.listen(0, "127.0.0.1", r));
    const res = await fetch(`http://127.0.0.1:${(broken.address() as AddressInfo).port}/containers`, { headers: { authorization: `Bearer ${SECRET}` } });
    expect(res.status).toBe(502);
    expect(await res.text()).not.toContain("token");
    await new Promise<void>((r) => broken.close(() => r()));
  });
});

describe("container health", () => {
  it("is one plain word, so it can be compared", () => {
    expect(["Up 3 days (healthy)", "Up 9 seconds (health: starting)", "Up 1 hour (unhealthy)", "Up 5 minutes"].map(healthOf)).toEqual(["healthy", "starting", "unhealthy", "none"]);
  });
});

describe("GET /usage", () => {
  it("says what each running container uses, the biggest first, and leaves out the stopped and the unknown", async () => {
    const { status, body } = await get("/usage");
    expect(status).toBe(200);
    expect(body).toEqual([
      { name: "assist-ant", memoryMB: 300, limitMB: 7686, cpuPercent: 1.5 },
      { name: "sonarr", memoryMB: 100, limitMB: 7686, cpuPercent: 1.5 },
    ]);
  });
});

describe("Docker's own numbers", () => {
  it("become memory without the file cache, and CPU as a share of one core, like `docker stats`", () => {
    const stats = {
      memory_stats: { usage: 300 * 1048576, limit: 1000 * 1048576, stats: { inactive_file: 100 * 1048576 } },
      cpu_stats: { cpu_usage: { total_usage: 3000 }, system_cpu_usage: 20000, online_cpus: 4 },
      precpu_stats: { cpu_usage: { total_usage: 1000 }, system_cpu_usage: 10000 },
    };
    expect(usageOf(stats)).toEqual({ memoryMB: 200, limitMB: 1000, cpuPercent: 80 });
    expect(usageOf({ memory_stats: {}, cpu_stats: {}, precpu_stats: {} })).toBeUndefined();
  });
});
