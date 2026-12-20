import { request } from "node:http";
import { z } from "zod";
import { isSafeName } from "./names.ts";

/** What the runner shows about a container. Environment, mounts and other labels are never copied. */
export interface ContainerInfo {
  /** The full container id. Commands use it, so a container named like another one's id cannot redirect them. */
  id: string;
  name: string;
  image: string;
  state: string;
  status: string;
  /** The Compose project (stack) the container belongs to, if any. */
  project?: string;
  /** Its Compose service name, if any. Needed to update just this container. */
  service?: string;
}

export interface DockerClient {
  listContainers(): Promise<ContainerInfo[]>;
  /** What a running container uses. Undefined when Docker reports nothing for it. */
  usage(id: string): Promise<ContainerUsage | undefined>;
}

/** What one running container uses right now. */
export interface ContainerUsage {
  memoryMB: number;
  limitMB: number;
  /** 100 is one whole core. */
  cpuPercent: number;
}

const cpuSchema = z.object({ cpu_usage: z.object({ total_usage: z.number() }).optional(), system_cpu_usage: z.number().optional(), online_cpus: z.number().optional() });
const statsSchema = z.object({
  memory_stats: z.object({ usage: z.number().optional(), limit: z.number().optional(), stats: z.record(z.string(), z.number()).optional() }),
  cpu_stats: cpuSchema,
  precpu_stats: cpuSchema,
});

/** Docker's counters as the numbers `docker stats` shows. Undefined when the kernel reports none. */
export function usageOf(input: unknown): ContainerUsage | undefined {
  const parsed = statsSchema.safeParse(input);
  if (!parsed.success) return undefined;
  const { memory_stats: memory, cpu_stats: now, precpu_stats: before } = parsed.data;
  if (memory.usage === undefined || memory.limit === undefined) return undefined;
  const mb = (bytes: number): number => Math.round(bytes / 1048576);
  const spent = (now.cpu_usage?.total_usage ?? 0) - (before.cpu_usage?.total_usage ?? 0);
  const passed = (now.system_cpu_usage ?? 0) - (before.system_cpu_usage ?? 0);
  const cpu = passed > 0 && spent > 0 ? (spent / passed) * (now.online_cpus ?? 1) * 100 : 0;
  // The file cache the kernel can drop at once is not counted as used.
  return { memoryMB: mb(memory.usage - (memory.stats?.["inactive_file"] ?? memory.stats?.["cache"] ?? 0)), limitMB: mb(memory.limit), cpuPercent: Math.round(cpu * 10) / 10 };
}

export interface DockerSocketClient extends DockerClient {
  /** The Compose project of one container, found by id, short id or name (used to find the runner's own stack). */
  projectOf(idOrName: string): Promise<string | undefined>;
}

const PROJECT_LABEL = "com.docker.compose.project";
const SERVICE_LABEL = "com.docker.compose.service";

const listSchema = z.array(
  z.object({
    Id: z.string(),
    Names: z.array(z.string()).min(1),
    Image: z.string(),
    State: z.string(),
    Status: z.string(),
    Labels: z.record(z.string(), z.string()).nullish(),
  }),
);
const inspectSchema = z.object({ Config: z.object({ Labels: z.record(z.string(), z.string()).nullish() }) });

/** Talks to the Docker Engine API over its unix socket. Only three read-only calls are made. */
export function createDockerClient(socketPath: string): DockerSocketClient {
  const getJson = (path: string): Promise<unknown> =>
    new Promise((resolve, reject) => {
      const req = request({ socketPath, path, method: "GET", timeout: 10_000 }, (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => chunks.push(c));
        res.on("end", () => {
          if ((res.statusCode ?? 500) >= 300) return reject(new Error(`docker answered ${res.statusCode}`));
          try {
            resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
          } catch {
            reject(new Error("docker did not answer with JSON"));
          }
        });
      });
      req.on("timeout", () => req.destroy(new Error("docker did not answer in time")));
      req.on("error", reject);
      req.end();
    });

  return {
    async listContainers() {
      const parsed = listSchema.parse(await getJson("/containers/json?all=1"));
      return parsed.map((c) => {
        // Labels can come from an image's author. Only plain names are kept, so no text can ride along.
        const plain = (value: string | undefined, max: number) => (value !== undefined && isSafeName(value, max) ? value : undefined);
        const project = plain(c.Labels?.[PROJECT_LABEL], 64);
        const service = plain(c.Labels?.[SERVICE_LABEL], 128);
        return {
          id: c.Id,
          name: (c.Names[0] ?? "").replace(/^\//, ""),
          image: c.Image,
          state: c.State,
          status: c.Status,
          ...(project ? { project } : {}),
          ...(service ? { service } : {}),
        };
      });
    },
    async usage(id) {
      if (!isSafeName(id, 128)) throw new Error("not a container reference");
      return usageOf(await getJson(`/containers/${id}/stats?stream=false`));
    },
    async projectOf(idOrName) {
      if (!isSafeName(idOrName, 128)) throw new Error("not a container reference");
      const parsed = inspectSchema.parse(await getJson(`/containers/${idOrName}/json`));
      return parsed.Config.Labels?.[PROJECT_LABEL] || undefined;
    },
  };
}
