import { join } from "node:path";
import { loadConfig } from "../config/load.ts";
import { createFileSecretStore } from "../secrets/store.ts";

// Usage: node src/cli/set-secret.ts <pack> <name> < file-with-the-value
// The value comes from standard input so it never appears in a command line or shell history.
const [pack, name] = process.argv.slice(2);
if (!pack || !name) {
  console.error("usage: node src/cli/set-secret.ts <pack> <name>   (value on standard input)");
  process.exit(2);
}
const chunks: Buffer[] = [];
for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
const value = Buffer.concat(chunks).toString("utf8").trim();
if (value.length === 0) {
  console.error("no value on standard input");
  process.exit(2);
}
const store = createFileSecretStore(join(loadConfig().paths.dataDir, "secrets"));
store.set(pack, name, value);
console.log(`stored ${pack}.${name} (${store.hint(pack, name)})`);
