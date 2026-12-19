import { lstatSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import type { ContainerInfo } from "./docker-client.ts";
import { isOwnStack, isSafeName } from "./names.ts";

export interface StackInfo {
  name: string;
  running: number;
  total: number;
  /** The stack that runs the assistant itself. */
  assistant: boolean;
}

const COMPOSE_FILES = ["compose.yaml", "compose.yml", "docker-compose.yaml", "docker-compose.yml"];

/** Stack folders (a real folder, a plain name, a compose file inside), with the containers Docker reports for each. */
export function listStacks(stacksDir: string, containers: ContainerInfo[], ownProject: string): StackInfo[] {
  const stacks: StackInfo[] = [];
  for (const name of readdirSync(stacksDir).sort()) {
    if (!isSafeName(name)) continue;
    const folder = join(stacksDir, name);
    if (!isRealFolder(folder) || !COMPOSE_FILES.some((file) => isFile(join(folder, file)))) continue;
    const members = containers.filter((c) => c.project === name);
    stacks.push({ name, running: members.filter((c) => c.state === "running").length, total: members.length, assistant: isOwnStack(name, ownProject) });
  }
  return stacks;
}

// A link could point outside the stacks folder, so only real folders count.
const isRealFolder = (path: string): boolean => {
  try {
    return lstatSync(path).isDirectory();
  } catch {
    return false;
  }
};
const isFile = (path: string): boolean => {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
};
