import { readFileSync } from "node:fs";
import { configSchema, type Config } from "./schema.ts";

export class ConfigError extends Error {}

/** Parse and validate config text. Throws ConfigError with every problem listed. */
export function parseConfig(text: string, source: string): Config {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    throw new ConfigError(`${source}: not valid JSON (${(e as Error).message})`);
  }
  const result = configSchema.safeParse(raw);
  if (!result.success) {
    const problems = result.error.issues
      .map((i) => `  - ${i.path.join(".") || "(root)"}: ${i.message}`)
      .join("\n");
    throw new ConfigError(`${source}: invalid config\n${problems}`);
  }
  return result.data;
}

/** A Docker install comes with the browser: it names it here, so web search needs no line in the config file. */
export const withBrowser = (config: Config, env: NodeJS.ProcessEnv): Config =>
  config.web || !env["WEB_BROWSER_URL"] ? config : { ...config, web: { browserUrl: env["WEB_BROWSER_URL"] } };

/** Read the JSON file named by CONFIG_PATH and validate it. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const path = env["CONFIG_PATH"];
  if (!path) {
    throw new ConfigError("CONFIG_PATH is not set: point it at your config JSON file");
  }
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (e) {
    throw new ConfigError(`cannot read config file ${path}: ${(e as Error).message}`);
  }
  return withBrowser(parseConfig(text, path), env);
}
