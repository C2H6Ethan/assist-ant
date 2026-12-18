// Fails if src/ or config/config.example.json contain hardcoded host paths.
// No whitelist: host paths belong in the git-ignored config file (design.md, Config).
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const FORBIDDEN = ["/Users/", "/volume1", "/volume2", "/home/"];

function listFiles(path) {
  if (statSync(path).isDirectory()) {
    return readdirSync(path).flatMap((name) => listFiles(join(path, name)));
  }
  return [path];
}

/** Return "file:line: text" for every forbidden path found under the given roots. */
export function findHostPaths(roots) {
  const hits = [];
  for (const root of roots) {
    for (const file of listFiles(root)) {
      readFileSync(file, "utf8")
        .split("\n")
        .forEach((line, i) => {
          for (const bad of FORBIDDEN) {
            if (line.includes(bad)) hits.push(`${file}:${i + 1}: contains ${bad}`);
          }
        });
    }
  }
  return hits;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const repo = resolve(fileURLToPath(import.meta.url), "..", "..");
  const hits = findHostPaths([join(repo, "src"), join(repo, "config", "config.example.json")]);
  if (hits.length > 0) {
    console.error("Hardcoded host paths found (put them in the config file):");
    for (const h of hits) console.error(`  ${h}`);
    process.exit(1);
  }
  console.log("check:paths ok");
}
