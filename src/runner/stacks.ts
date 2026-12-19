import { lstatSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import type { ContainerInfo } from "./docker-client.ts";

export interface StackInfo {
  name: string;
  running: number;
  total: number;
  /** The stack that runs the assistant itself. */
  assistant: boolean;
}

/** A stack name is one plain path segment. Anything else never reaches a command or a path. */
export const SAFE_STACK_NAME = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;

const COMPOSE_FILES = ["compose.yaml", "compose.yml", "docker-compose.yaml", "docker-compose.yml"];

/** Stack folders (a real folder, a plain name, a compose file inside), with the containers Docker reports for each. */
export function listStacks(stacksDir: string, containers: ContainerInfo[], ownProject: string | undefined): StackInfo[] {
  const stacks: StackInfo[] = [];
  for (const name of readdirSync(stacksDir).sort()) {
    if (!SAFE_STACK_NAME.test(name)) continue;
    const folder = join(stacksDir, name);
    if (!isRealFolder(folder) || !COMPOSE_FILES.some((file) => isFile(join(folder, file)))) continue;
    const members = containers.filter((c) => c.project === name);
    stacks.push({ name, running: members.filter((c) => c.state === "running").length, total: members.length, assistant: name === ownProject });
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
